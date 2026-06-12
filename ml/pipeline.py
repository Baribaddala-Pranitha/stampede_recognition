import cv2
import numpy as np
import threading
import time
import base64
import os
import pickle
from collections import deque
from ultralytics import YOLO

class StampedePipeline:
    def __init__(self, broadcast_callback=None, heatmap_callback=None, video_source=0, model_path="yolov8n.pt", is_video_analysis=False):
        self.broadcast_callback = broadcast_callback
        self.heatmap_callback = heatmap_callback
        self.last_heatmap_time = 0
        self.video_source = video_source
        self.running = False
        self.thread = None
        self.model = YOLO(model_path)
        self.is_video_analysis = is_video_analysis
        
        self.prev_gray = None
        self.prev_centers = {} # {track_id: (x, y)}
        
        self.risk_history = deque(maxlen=10) # Temporal smoothing over 10 frames
        self.recording = False
        self.record_out = None
        self.record_frames = 0
        self.high_risk_consecutive_frames = 0
        
        self.record_dir = os.path.join(os.path.dirname(__file__), "..", "backend", "recordings")
        os.makedirs(self.record_dir, exist_ok=True)
        
        self.analysis_results = {
            "timeline": [],
            "alerts": []
        }

    def start(self):
        if not self.running:
            self.running = True
            if self.is_video_analysis:
                self._run_pipeline() # run synchronously for analysis
            else:
                self.thread = threading.Thread(target=self._run_pipeline)
                self.thread.daemon = True
                self.thread.start()

    def stop(self):
        self.running = False
        if self.thread:
            self.thread.join()

    def _run_pipeline(self):
        cap = cv2.VideoCapture(self.video_source)
        if not cap.isOpened():
            print(f"Could not open video source {self.video_source}.")
            self.running = False
            return

        if self.is_video_analysis:
            # We don't generate annotated video to save time. 
            # We will rely on original video + frontend canvas.
            ts = int(time.time())
            self.analysis_results["videoUrl"] = f"http://localhost:8000/recordings/analyzed_{ts}.mp4"

        frame_count = 0
        while self.running:
            ret, frame = cap.read()
            if not ret:
                break
                
            if self.is_video_analysis and frame_count > 450: # Limit to ~15 secs (at 30fps)
                break
                
            # Process every 3rd frame for performance optimization
            if frame_count % 3 != 0:
                frame_count += 1
                continue
                
            frame = cv2.resize(frame, (640, 360))
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            annotated_frame = frame.copy()
            
            # 1. YOLOv8 Detection
            results = self.model(frame, classes=[0], verbose=False)
            
            density_count = 0
            boxes = []
            
            if results and results[0].boxes:
                density_count = len(results[0].boxes)
                boxes = results[0].boxes.xywh.cpu().numpy()
                # Remove plot() to save time if we don't need it, but we need it for live monitor
                annotated_frame = results[0].plot() if not self.is_video_analysis else frame.copy()
            
            # 2. Frame Difference for Motion
            vel_mean = 0.0
            vel_var = 0.0
            if self.prev_gray is not None:
                diff = cv2.absdiff(self.prev_gray, gray)
                _, thresh = cv2.threshold(diff, 25, 255, cv2.THRESH_BINARY)
                motion_pixels = cv2.countNonZero(thresh)
                vel_var = motion_pixels / (640 * 360) * 100.0 # scale 0-100
                vel_mean = vel_var
                
            self.prev_gray = gray
            
            # 3. Extract points and zones
            h, w = frame.shape[:2]
            zone_counts = {"A": 0, "B": 0, "C": 0, "D": 0} # TL, TR, BL, BR
            points = []
            
            for box in boxes:
                cx, cy, _, _ = box
                points.append({"x": float(cx / w), "y": float(cy / h)})
                
                if cx < w/2 and cy < h/2: zone_counts["A"] += 1
                elif cx >= w/2 and cy < h/2: zone_counts["B"] += 1
                elif cx < w/2 and cy >= h/2: zone_counts["C"] += 1
                else: zone_counts["D"] += 1
            
            dir_var = 0.0 # Omitted for performance
                
            # Heatmap Data (Points)
            now = time.time()
            if now - self.last_heatmap_time >= 0.3:
                self.last_heatmap_time = now
                if self.heatmap_callback:
                    self.heatmap_callback({
                        "points": points,
                        "risk": smoothed_risk if 'smoothed_risk' in locals() else 0, # will use global risk
                        "timestamp": now
                    })
            
            # 4. Zone Risk
            max_zone_capacity = 10 
            zone_risks = {
                "A": min(100, int((zone_counts["A"] / max_zone_capacity) * 100)),
                "B": min(100, int((zone_counts["B"] / max_zone_capacity) * 100)),
                "C": min(100, int((zone_counts["C"] / max_zone_capacity) * 100)),
                "D": min(100, int((zone_counts["D"] / max_zone_capacity) * 100))
            }
            
            cv2.line(annotated_frame, (w//2, 0), (w//2, h), (255, 255, 255), 1)
            cv2.line(annotated_frame, (0, h//2), (w, h//2), (255, 255, 255), 1)
            
            for zone, zr in zone_risks.items():
                if zr > 70:
                    pt1 = (0 if zone in ["A", "C"] else w//2, 0 if zone in ["A", "B"] else h//2)
                    pt2 = (w//2 if zone in ["A", "C"] else w, h//2 if zone in ["A", "B"] else h)
                    zone_overlay = np.zeros_like(frame, dtype=np.uint8)
                    cv2.rectangle(zone_overlay, pt1, pt2, (0, 0, 255), -1)
                    annotated_frame = cv2.addWeighted(annotated_frame, 0.8, zone_overlay, 0.2, 0)
            
            # 5. Global Risk Prediction
            density_score = min(100, (density_count / 30.0) * 100)
            motion_score = min(100, (vel_var / 5.0) * 100) 
            dir_score = min(100, (dir_var / 2.0) * 100)
            
            raw_risk = 0.5 * density_score + 0.3 * motion_score + 0.2 * dir_score
            self.risk_history.append(raw_risk)
            smoothed_risk = int(np.mean(self.risk_history))
            
            if smoothed_risk > 70: 
                risk_category = "HIGH RISK"
                self.high_risk_consecutive_frames += 1
            elif smoothed_risk > 40: 
                risk_category = "WARNING"
                self.high_risk_consecutive_frames = 0
            else:
                risk_category = "SAFE"
                self.high_risk_consecutive_frames = 0
                
            trigger_alert = self.high_risk_consecutive_frames >= 3
            
            # Log debug values
            print(f"[DEBUG] Frame: {frame_count} | Density: {density_count} | Motion Var: {vel_var:.2f} | Dir Var: {dir_var:.2f} | Risk: {smoothed_risk} | Category: {risk_category}")
            
            # 6. Event Recording
            if trigger_alert and not self.recording and not self.is_video_analysis:
                self.recording = True
                self.record_frames = 0
                ts = int(time.time())
                path = os.path.join(self.record_dir, f"incident_{ts}.mp4")
                fourcc = cv2.VideoWriter_fourcc(*'mp4v')
                self.record_out = cv2.VideoWriter(path, fourcc, 20.0, (640, 360))
            
            if self.recording:
                if self.record_out:
                    self.record_out.write(annotated_frame)
                self.record_frames += 1
                if self.record_frames > 100: # 5 seconds
                    self.recording = False
                    if self.record_out:
                        self.record_out.release()
                        self.record_out = None
            
            # Base64 encode frame
            _, buffer = cv2.imencode('.jpg', annotated_frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
            frame_b64 = base64.b64encode(buffer).decode('utf-8')

            metrics = {
                "density_count": density_count,
                "velocity_mean": vel_mean,
                "velocity_variance": vel_var,
                "direction_variance": dir_var,
                "risk_score": smoothed_risk,
                "risk_category": risk_category,
                "zone_risks": zone_risks,
                "heatmap_data": points,
                "frame": frame_b64,
                "timestamp": time.time(),
                "trigger_alert": trigger_alert
            }
            
            if self.is_video_analysis:
                self.analysis_results["timeline"].append({
                    "time": frame_count,
                    "risk": smoothed_risk,
                    "density": density_count,
                    "heatmap": points
                })
                if trigger_alert and self.high_risk_consecutive_frames == 3:
                    self.analysis_results["alerts"].append({
                        "frame": frame_count,
                        "risk": smoothed_risk,
                        "message": "High risk detected in video analysis"
                    })
            
            if self.broadcast_callback:
                self.broadcast_callback(metrics)
                
            if not self.is_video_analysis:
                time.sleep(0.05) 
            
            frame_count += 1
            
        cap.release()
        if self.record_out:
            self.record_out.release()
        self.running = False
