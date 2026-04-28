import cv2
import numpy as np
import threading
import time
import base64
import os
import pickle
from ultralytics import YOLO

class StampedePipeline:
    def __init__(self, broadcast_callback, model_path="yolov8n.pt", rf_model_path="ml/models/rf_model.pkl"):
        self.broadcast_callback = broadcast_callback
        self.running = False
        self.thread = None
        self.model = YOLO(model_path)
        self.rf_model = None
        
        # Load RF model if exists
        rf_path = os.path.join(os.path.dirname(__file__), "..", rf_model_path)
        if os.path.exists(rf_path):
            with open(rf_path, 'rb') as f:
                self.rf_model = pickle.load(f)

        self.prev_gray = None
        self.prev_centers = {} # Dictionary to store {track_id: (x, y)}

    def start(self):
        if not self.running:
            self.running = True
            self.thread = threading.Thread(target=self._run_pipeline)
            self.thread.daemon = True
            self.thread.start()

    def stop(self):
        self.running = False
        if self.thread:
            self.thread.join()

    def _run_pipeline(self):
        cap = cv2.VideoCapture(0) # Use 0 for webcam, or change to RTSP/file
        if not cap.isOpened():
            print("Could not open video source.")
            self.running = False
            return

        frame_count = 0
        while self.running:
            ret, frame = cap.read()
            if not ret:
                break
                
            frame = cv2.resize(frame, (640, 480))
            gray = cv2.cvtColor(frame, cv2.COLOR_BGR2GRAY)
            
            # 1. YOLOv8 Tracking
            results = self.model.track(frame, persist=True, tracker="bytetrack.yaml", classes=[0], verbose=False) # class 0 is person
            
            density_count = 0
            if results and results[0].boxes:
                density_count = len(results[0].boxes)
                # Draw boxes
                annotated_frame = results[0].plot()
            else:
                annotated_frame = frame
                
            # 2. Optical Flow (Motion Features)
            vel_mean = 0.0
            vel_var = 0.0
            if self.prev_gray is not None:
                flow = cv2.calcOpticalFlowFarneback(self.prev_gray, gray, None, 0.5, 3, 15, 3, 5, 1.2, 0)
                mag, ang = cv2.cartToPolar(flow[..., 0], flow[..., 1])
                vel_mean = float(np.mean(mag))
                vel_var = float(np.var(mag))
            self.prev_gray = gray
            
            # 3. Density Grid (8x8) and Directional Features
            grid_size = 8
            h, w = frame.shape[:2]
            cell_h, cell_w = max(1, h // grid_size), max(1, w // grid_size)
            
            grid_counts = np.zeros((grid_size, grid_size))
            angles = []
            
            current_centers = {}
            if results and results[0].boxes and results[0].boxes.id is not None:
                boxes = results[0].boxes.xywh.cpu().numpy()
                track_ids = results[0].boxes.id.cpu().numpy()
                
                for box, track_id in zip(boxes, track_ids):
                    cx, cy, _, _ = box
                    # Density mapping
                    grid_x = min(int(cx // cell_w), grid_size - 1)
                    grid_y = min(int(cy // cell_h), grid_size - 1)
                    grid_counts[grid_y, grid_x] += 1
                    
                    # Directional tracking
                    current_centers[track_id] = (cx, cy)
                    if track_id in self.prev_centers:
                        px, py = self.prev_centers[track_id]
                        dx, dy = cx - px, cy - py
                        if dx != 0 or dy != 0:
                            angle = np.arctan2(dy, dx)
                            angles.append(angle)
            
            self.prev_centers = current_centers
            
            # Compute variance of density across the grid cells
            density_var = float(np.var(grid_counts))
            density_max = float(np.max(grid_counts)) / (density_count + 1e-5) # normalize
            
            # Compute Directional Entropy (using histogram of angles)
            dir_entropy = 0.0
            if angles:
                hist, _ = np.histogram(angles, bins=8, range=(-np.pi, np.pi), density=True)
                hist = hist[hist > 0]
                dir_entropy = float(-np.sum(hist * np.log2(hist)))
            
            # 4. Risk Prediction
            risk_score = 0
            risk_category = "Low"
            
            if self.rf_model:
                features = np.array([[density_max, density_var, vel_mean, vel_var, dir_entropy]])
                pred_class = self.rf_model.predict(features)[0]
                # Predict probability for smoothing
                probs = self.rf_model.predict_proba(features)[0]
                
                # Convert class to score
                if pred_class == 0:
                    risk_score = int(probs[0] * 30)
                    risk_category = "Low"
                elif pred_class == 1:
                    risk_score = int(30 + probs[1] * 40)
                    risk_category = "Medium"
                else:
                    risk_score = int(70 + probs[2] * 30)
                    risk_category = "High"
            else:
                # Fallback heuristic
                risk_score = min(100, int((density_count / 10) * 100))
                risk_category = "High" if risk_score > 70 else "Medium" if risk_score > 30 else "Low"

            # Base64 encode frame
            _, buffer = cv2.imencode('.jpg', annotated_frame, [cv2.IMWRITE_JPEG_QUALITY, 80])
            frame_b64 = base64.b64encode(buffer).decode('utf-8')

            metrics = {
                "density_count": density_count,
                "velocity_mean": vel_mean,
                "velocity_variance": vel_var,
                "risk_score": risk_score,
                "risk_category": risk_category,
                "frame": frame_b64
            }
            
            if self.broadcast_callback:
                self.broadcast_callback(metrics)
                
            time.sleep(0.05) # simulate 20 FPS processing limit
            
        cap.release()
