import asyncio
import json
import os
import sys
from fastapi import FastAPI, WebSocket, WebSocketDisconnect
from fastapi.middleware.cors import CORSMiddleware
import uvicorn
from pymongo import MongoClient
import time
from datetime import datetime
import threading

sys.path.append(os.path.join(os.path.dirname(__file__), '..'))
from ml.pipeline import StampedePipeline

app = FastAPI()

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

MONGO_URI = os.getenv("MONGO_URI", "mongodb://localhost:27017/")
try:
    client = MongoClient(MONGO_URI, serverSelectionTimeoutMS=2000)
    db = client.stampede_db
    alerts_collection = db.alerts
    metrics_collection = db.metrics
    client.server_info()
    MONGO_AVAILABLE = True
except Exception as e:
    print("MongoDB not available, running without DB")
    MONGO_AVAILABLE = False

class ConnectionManager:
    def __init__(self):
        self.active_connections: list[WebSocket] = []

    async def connect(self, websocket: WebSocket):
        await websocket.accept()
        self.active_connections.append(websocket)

    def disconnect(self, websocket: WebSocket):
        if websocket in self.active_connections:
            self.active_connections.remove(websocket)

    async def broadcast(self, message: dict):
        for connection in self.active_connections:
            try:
                await connection.send_text(json.dumps(message))
            except Exception:
                pass

manager = ConnectionManager()

pipeline_instance = None
loop = None

@app.on_event("startup")
def startup_event():
    global loop
    loop = asyncio.get_running_loop()

@app.get("/")
def read_root():
    return {"status": "ok"}

@app.post("/stream/start")
async def start_stream():
    global pipeline_instance
    if pipeline_instance and pipeline_instance.running:
        return {"status": "already running"}
    
    pipeline_instance = StampedePipeline(broadcast_callback=broadcast_metrics)
    pipeline_instance.start()
    return {"status": "started"}

@app.post("/stream/stop")
async def stop_stream():
    global pipeline_instance
    if pipeline_instance:
        pipeline_instance.stop()
        pipeline_instance = None
    return {"status": "stopped"}

@app.get("/alerts")
def get_alerts():
    if MONGO_AVAILABLE:
        alerts = list(alerts_collection.find().sort("timestamp", -1).limit(50))
        for a in alerts:
            a["_id"] = str(a["_id"])
        return alerts
    return []

@app.get("/metrics")
def get_metrics():
    if MONGO_AVAILABLE:
        metrics = list(metrics_collection.find().sort("timestamp", -1).limit(100))
        for m in metrics:
            m["_id"] = str(m["_id"])
        return metrics
    return []

@app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        while True:
            data = await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)

def broadcast_metrics(metrics: dict):
    if MONGO_AVAILABLE:
        try:
            metrics_collection.insert_one({**metrics, "timestamp": datetime.utcnow()})
            if metrics.get("risk_score", 0) > 70:
                alerts_collection.insert_one({
                    "timestamp": datetime.utcnow(),
                    "level": "Critical",
                    "message": "High risk of stampede detected!",
                    "risk_score": metrics["risk_score"]
                })
        except Exception:
            pass
    
    if loop:
        asyncio.run_coroutine_threadsafe(manager.broadcast(metrics), loop)

if __name__ == "__main__":
    uvicorn.run("backend.main:app", host="0.0.0.0", port=8000, reload=True)
