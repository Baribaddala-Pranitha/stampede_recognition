import asyncio
import json
import os
import sys
from fastapi import FastAPI, WebSocket, WebSocketDisconnect, UploadFile, File
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
import uvicorn
import shutil
from pymongo import MongoClient
import time
from datetime import datetime
import threading
import socketio

sys.path.append(os.path.join(os.path.dirname(__file__), '..'))
from ml.pipeline import StampedePipeline

fastapi_app = FastAPI()
sio = socketio.AsyncServer(async_mode='asgi', cors_allowed_origins='*')
app = socketio.ASGIApp(sio, other_asgi_app=fastapi_app)

fastapi_app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

recordings_dir = os.path.join(os.path.dirname(__file__), "recordings")
os.makedirs(recordings_dir, exist_ok=True)
fastapi_app.mount("/recordings", StaticFiles(directory=recordings_dir), name="recordings")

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

@fastapi_app.on_event("startup")
def startup_event():
    global loop
    loop = asyncio.get_running_loop()

@fastapi_app.get("/")
def read_root():
    return {"status": "ok"}

@fastapi_app.post("/stream/start")
async def start_stream():
    global pipeline_instance
    if pipeline_instance and pipeline_instance.running:
        return {"status": "already running"}
    
    pipeline_instance = StampedePipeline(broadcast_callback=broadcast_metrics, heatmap_callback=broadcast_heatmap)
    pipeline_instance.start()
    return {"status": "started"}

@fastapi_app.post("/stream/stop")
async def stop_stream():
    global pipeline_instance
    if pipeline_instance:
        pipeline_instance.stop()
        pipeline_instance = None
    return {"status": "stopped"}

analysis_jobs = {}

from fastapi import Form, BackgroundTasks

@fastapi_app.post("/upload-chunk")
async def upload_chunk(
    file: UploadFile = File(...),
    chunkIndex: int = Form(...),
    totalChunks: int = Form(...),
    jobId: str = Form(...),
    fileName: str = Form(...)
):
    temp_dir = os.path.join(os.path.dirname(__file__), "temp")
    os.makedirs(temp_dir, exist_ok=True)
    temp_path = os.path.join(temp_dir, f"{jobId}_{fileName}")

    # Enforce 10MB limit (approximate, since frontend chunk might be slightly off)
    if chunkIndex == 0 and totalChunks > 10: # Assuming 1MB chunks
        pass # Could return error, but let frontend handle strict limit

    mode = "ab" if chunkIndex > 0 else "wb"
    with open(temp_path, mode) as f:
        f.write(await file.read())
        
    return {"status": "uploaded", "chunkIndex": chunkIndex}

@fastapi_app.post("/analyze-start/{jobId}")
async def start_analysis(jobId: str, fileName: str = Form(...), background_tasks: BackgroundTasks = BackgroundTasks()):
    temp_path = os.path.join(os.path.dirname(__file__), "temp", f"{jobId}_{fileName}")
    
    if not os.path.exists(temp_path):
        return {"status": "error", "message": "File not found"}
        
    analysis_jobs[jobId] = {"status": "processing", "results": None}
    
    background_tasks.add_task(process_video_task, jobId, temp_path)
    
    return {"status": "started"}

def process_video_task(jobId: str, file_path: str):
    try:
        pipeline = StampedePipeline(video_source=file_path, is_video_analysis=True)
        pipeline.start()
        results = pipeline.analysis_results
        
        ts = int(time.time())
        final_video_name = f"analyzed_{ts}.mp4"
        final_video_path = os.path.join(os.path.dirname(__file__), "recordings", final_video_name)
        shutil.copy(file_path, final_video_path)
        
        analysis_jobs[jobId]["status"] = "completed"
        analysis_jobs[jobId]["results"] = {
            "videoUrl": f"http://localhost:8000/recordings/{final_video_name}",
            "riskTimeline": results.get("timeline", []),
            "alerts": results.get("alerts", []),
            "heatmapData": [frame.get("heatmap", []) for frame in results.get("timeline", [])]
        }
    except Exception as e:
        analysis_jobs[jobId]["status"] = "error"
        analysis_jobs[jobId]["error"] = str(e)
    finally:
        try:
            os.remove(file_path)
        except Exception:
            pass

@fastapi_app.get("/analysis-status/{jobId}")
def get_analysis_status(jobId: str):
    if jobId not in analysis_jobs:
        return {"status": "not_found"}
    return analysis_jobs[jobId]

@fastapi_app.get("/alerts")
def get_alerts():
    if MONGO_AVAILABLE:
        alerts = list(alerts_collection.find().sort("timestamp", -1).limit(50))
        for a in alerts:
            a["_id"] = str(a["_id"])
        return alerts
    return []

@fastapi_app.get("/metrics")
def get_metrics():
    if MONGO_AVAILABLE:
        metrics = list(metrics_collection.find().sort("timestamp", -1).limit(100))
        for m in metrics:
            m["_id"] = str(m["_id"])
        return metrics
    return []

@fastapi_app.websocket("/ws")
async def websocket_endpoint(websocket: WebSocket):
    await manager.connect(websocket)
    try:
        while True:
            data = await websocket.receive_text()
    except WebSocketDisconnect:
        manager.disconnect(websocket)

last_alert_time = 0

def broadcast_heatmap(heatmap_data: dict):
    if loop:
        asyncio.run_coroutine_threadsafe(sio.emit('heatmap', heatmap_data), loop)

def broadcast_metrics(metrics: dict):
    global last_alert_time
    if MONGO_AVAILABLE:
        try:
            metrics_collection.insert_one({**metrics, "timestamp": datetime.utcnow()})
            if metrics.get("trigger_alert", False):
                now = time.time()
                if now - last_alert_time > 5:
                    alerts_collection.insert_one({
                        "timestamp": datetime.utcnow(),
                        "level": metrics.get("risk_category", "HIGH RISK"),
                        "message": "High risk of stampede detected!",
                        "risk_score": metrics["risk_score"]
                    })
                    last_alert_time = now
        except Exception:
            pass
    
    if loop:
        asyncio.run_coroutine_threadsafe(manager.broadcast(metrics), loop)

if __name__ == "__main__":
    uvicorn.run("backend.main:app", host="0.0.0.0", port=8000, reload=True)
