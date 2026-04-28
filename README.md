# Stampede Detection and Crowd Risk Prediction System

A production-grade, real-time computer vision system built to predict and detect stampede risks in crowded environments using deep learning and a full-stack architecture.

## Overview
This system ingests live video streams, tracks persons using YOLOv8 + ByteTrack, extracts density and motion features (optical flow), and predicts a real-time risk score using a machine learning model.

### Key Features
1. **Real-time Person Detection & Tracking**: Powered by YOLOv8 and ByteTrack to track individuals continuously across frames.
2. **Motion Instability Analysis**: Uses dense optical flow to capture sudden movements and crowd volatility.
3. **Risk Prediction Engine**: A Random Forest model to compute a normalized risk score based on density and velocity features.
4. **Early Warning System**: Real-time alerts logged whenever the risk score exceeds predefined thresholds.
5. **Modern Dashboard**: A premium React dashboard showing live feed, real-time gauges, time-series charts, and alert logs.

## Folder Structure
- `/frontend` - React Application (Vite + Recharts) for the real-time UI dashboard.
- `/backend` - FastAPI server handling REST endpoints and WebSocket connections.
- `/ml` - Python ML Pipeline (YOLOv8, Optical Flow, Scikit-learn Random Forest).

## Technology Stack
- **Frontend**: React, Vite, Recharts, Lucide Icons
- **Backend**: FastAPI, Uvicorn, WebSockets
- **Machine Learning**: Ultralytics (YOLOv8), OpenCV, Scikit-Learn
- **Database**: MongoDB (Optional, mocked if unavailable)

## Setup Instructions

### 1. Backend & ML Environment Setup
Ensure you have Python 3.9+ installed.
```bash
# Create and activate a virtual environment
python -m venv venv
# Windows:
.\venv\Scripts\activate
# Linux/Mac:
source venv/bin/activate

# Install dependencies
pip install fastapi uvicorn websockets pymongo ultralytics opencv-python scikit-learn numpy scipy filterpy

# Train the dummy Random Forest Risk Model
python ml/train_dummy_model.py

# Start the FastAPI server
python backend/main.py
```
*The backend will run on `http://localhost:8000`.*

### 2. Frontend Setup
Make sure you have Node.js installed.
```bash
cd frontend

# Install dependencies
npm install

# Start the development server
npm run dev
```
*The frontend will be accessible at `http://localhost:5173`.*

## Usage
1. Open the React dashboard in your browser.
2. Click **Start Monitor** to begin processing the video feed (Defaults to Webcam 0).
3. The dashboard will connect via WebSocket, streaming bounding-box overlays, metrics, and triggering alerts if the risk score crosses 70.
4. Click **Stop Monitor** to stop processing.

## Customization
- **Video Source**: To use an RTSP stream or an MP4 file, modify the `cv2.VideoCapture(0)` line in `ml/pipeline.py` to point to your URL or file path.
- **Risk Model**: The model in `ml/train_dummy_model.py` uses synthetic data. For a production deployment, replace the training script logic with real dataset extraction and re-train the model.
