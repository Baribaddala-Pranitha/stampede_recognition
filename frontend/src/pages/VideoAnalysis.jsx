import React, { useState, useRef, useEffect } from 'react';
import { Upload, FileVideo, Play, Loader, Activity, AlertTriangle, Users, XCircle, RefreshCw } from 'lucide-react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import '../index.css';

export default function VideoAnalysis() {
  const [file, setFile] = useState(null);
  const [localVideoUrl, setLocalVideoUrl] = useState(null);
  const [isDragging, setIsDragging] = useState(false);
  
  // idle, compressing, uploading, processing, completed, error, canceled
  const [uploadStatus, setUploadStatus] = useState('idle'); 
  const [uploadProgress, setUploadProgress] = useState(0);
  const [results, setResults] = useState(null);
  const [showHeatmap, setShowHeatmap] = useState(true);
  
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const reqRef = useRef(null);
  
  const cancelRef = useRef(false);
  const abortControllerRef = useRef(null);

  const handleDragOver = (e) => {
    e.preventDefault();
    setIsDragging(true);
  };

  const handleDragLeave = (e) => {
    e.preventDefault();
    setIsDragging(false);
  };

  const handleDrop = (e) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files && e.dataTransfer.files[0]) {
      handleFile(e.dataTransfer.files[0]);
    }
  };

  const handleFileSelect = (e) => {
    if (e.target.files && e.target.files[0]) {
      handleFile(e.target.files[0]);
    }
  };

  const handleFile = (selectedFile) => {
    if (!selectedFile) return;
    if (!selectedFile.type.startsWith('video/')) {
      alert("Please upload a valid video file.");
      return;
    }
    // 10MB limit enforcement
    if (selectedFile.size > 10 * 1024 * 1024) {
      alert("File size exceeds 10MB limit.");
      return;
    }
    
    setFile(selectedFile);
    setLocalVideoUrl(URL.createObjectURL(selectedFile));
    setUploadStatus('idle');
    setUploadProgress(0);
    setResults(null);
    cancelRef.current = false;
  };

  const startUpload = async () => {
    if (!file) return;
    
    cancelRef.current = false;
    abortControllerRef.current = new AbortController();
    
    try {
      // 1. Compress Video (Simulated)
      setUploadStatus('compressing');
      await new Promise(resolve => setTimeout(resolve, 1500)); // Simulate compression logic
      if (cancelRef.current) throw new Error("Canceled");
      
      // 2. Chunk Upload (5MB or 1MB for better granularity here)
      setUploadStatus('uploading');
      const chunkSize = 1024 * 1024; // 1MB chunks
      const totalChunks = Math.ceil(file.size / chunkSize);
      const jobId = Date.now().toString();
      
      for (let i = 0; i < totalChunks; i++) {
        if (cancelRef.current) throw new Error("Canceled");
        
        const chunk = file.slice(i * chunkSize, (i + 1) * chunkSize);
        const formData = new FormData();
        formData.append('file', chunk);
        formData.append('chunkIndex', i);
        formData.append('totalChunks', totalChunks);
        formData.append('jobId', jobId);
        formData.append('fileName', file.name);
        
        const res = await fetch('http://localhost:8000/upload-chunk', {
          method: 'POST',
          body: formData,
          signal: abortControllerRef.current.signal
        });
        
        if (!res.ok) throw new Error("Chunk upload failed");
        
        setUploadProgress(Math.round(((i + 1) / totalChunks) * 100));
      }
      
      // 3. Start Processing in Background
      setUploadStatus('processing');
      const startFormData = new FormData();
      startFormData.append('fileName', file.name);
      
      const startRes = await fetch(`http://localhost:8000/analyze-start/${jobId}`, {
        method: 'POST',
        body: startFormData,
        signal: abortControllerRef.current.signal
      });
      
      if (!startRes.ok) throw new Error("Failed to start analysis");
      
      // 4. Poll Status
      pollStatus(jobId);
      
    } catch (err) {
      if (err.name === 'AbortError' || err.message === 'Canceled') {
        setUploadStatus('canceled');
      } else {
        console.error(err);
        setUploadStatus('error');
      }
    }
  };

  const pollStatus = (jobId) => {
    const interval = setInterval(async () => {
      if (cancelRef.current) {
        clearInterval(interval);
        return;
      }
      try {
        const res = await fetch(`http://localhost:8000/analysis-status/${jobId}`);
        const data = await res.json();
        
        if (data.status === 'completed') {
          clearInterval(interval);
          setResults(data.results);
          setUploadStatus('completed');
        } else if (data.status === 'error') {
          clearInterval(interval);
          setUploadStatus('error');
        }
      } catch (err) {
        console.error("Polling error", err);
      }
    }, 2000); // Poll every 2 seconds to not overwhelm backend
  };

  const cancelUpload = () => {
    cancelRef.current = true;
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
    }
    setUploadStatus('canceled');
  };

  const getRiskColor = (score) => {
    if (score > 70) return 'var(--accent-red)';
    if (score > 40) return 'var(--accent-yellow)';
    return 'var(--accent-green)';
  };

  // Canvas Heatmap Overlay Sync
  const drawHeatmap = () => {
    if (!videoRef.current || !canvasRef.current || !results?.heatmapData) return;
    
    const video = videoRef.current;
    const canvas = canvasRef.current;
    const ctx = canvas.getContext('2d');
    
    const cw = canvas.width;
    const ch = canvas.height;
    
    if (!showHeatmap) {
      ctx.clearRect(0, 0, cw, ch);
      reqRef.current = requestAnimationFrame(drawHeatmap);
      return;
    }
    
    // Ensure canvas size matches its CSS layout
    const rect = canvas.getBoundingClientRect();
    if (cw !== rect.width || ch !== rect.height) {
      canvas.width = rect.width;
      canvas.height = rect.height;
    }
    
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    
    // Video is ~30fps
    const currentFrame = Math.floor(video.currentTime * 30);
    
    let points = [];
    if (results.riskTimeline) {
      for (let i = results.riskTimeline.length - 1; i >= 0; i--) {
        if (results.riskTimeline[i].time <= currentFrame) {
          points = results.riskTimeline[i].heatmap || [];
          break;
        }
      }
    }
    
    if (points && points.length > 0) {
      ctx.globalCompositeOperation = 'screen';
      const radius = 60; // 40-80 pixels
      
      points.forEach(pt => {
        const cx = pt.x * canvas.width;
        const cy = pt.y * canvas.height;
        
        const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
        grad.addColorStop(0, 'rgba(255, 0, 0, 0.8)');     // center red
        grad.addColorStop(0.5, 'rgba(255, 255, 0, 0.4)'); // mid yellow
        grad.addColorStop(1, 'rgba(0, 255, 0, 0)');       // outer transparent
        
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.arc(cx, cy, radius, 0, 2 * Math.PI);
        ctx.fill();
      });
      
      ctx.globalCompositeOperation = 'source-over';
    }
    
    reqRef.current = requestAnimationFrame(drawHeatmap);
  };

  useEffect(() => {
    const video = videoRef.current;
    if (video) {
      video.addEventListener('play', () => {
        reqRef.current = requestAnimationFrame(drawHeatmap);
      });
      video.addEventListener('pause', () => {
        if (reqRef.current) cancelAnimationFrame(reqRef.current);
      });
      video.addEventListener('seeked', () => {
        drawHeatmap();
      });
    }
    return () => {
      if (reqRef.current) cancelAnimationFrame(reqRef.current);
    };
  }, [results, localVideoUrl]);

  // Aggregate current risk from timeline
  const [currentRisk, setCurrentRisk] = useState(0);
  useEffect(() => {
    if (!results || !videoRef.current) return;
    
    const updateRisk = () => {
      const currentFrame = Math.floor(videoRef.current.currentTime * 30);
      let risk = 0;
      for (let i = results.riskTimeline.length - 1; i >= 0; i--) {
        if (results.riskTimeline[i].time <= currentFrame) {
          risk = results.riskTimeline[i].risk || 0;
          break;
        }
      }
      setCurrentRisk(risk);
    };
    
    const interval = setInterval(updateRisk, 100);
    return () => clearInterval(interval);
  }, [results]);

  return (
    <>
      <div className="header">
        <div>
          <h1 className="header-title">Video Analysis</h1>
          <p style={{ color: 'var(--text-muted)' }}>Post-event stampede risk assessment</p>
        </div>
        <div>
          <button className="btn" onClick={() => setShowHeatmap(!showHeatmap)}>
            {showHeatmap ? "Hide Heatmap" : "Show Heatmap"}
          </button>
        </div>
      </div>

      <div className="dashboard-grid">
        {/* Main Video View */}
        <div className="glass-panel video-container" style={{ position: 'relative' }}>
          {localVideoUrl ? (
            <div style={{ position: 'relative', width: '100%', height: '100%', display: 'flex', background: '#000', borderRadius: 12, overflow: 'hidden' }}>
              <video 
                ref={videoRef}
                src={results ? results.videoUrl : localVideoUrl} 
                controls={uploadStatus === 'completed'}
                autoPlay={uploadStatus === 'idle'}
                loop={uploadStatus === 'idle'}
                muted={uploadStatus !== 'completed'}
                style={{ width: '100%', maxHeight: '100%', objectFit: 'contain' }}
                crossOrigin="anonymous"
              />
              
              {results && (
                <canvas 
                  ref={canvasRef}
                  width={640} height={360}
                  style={{ 
                    position: 'absolute', top: 0, left: 0, width: '100%', height: '100%', 
                    pointerEvents: 'none', objectFit: 'contain' 
                  }} 
                />
              )}

              {/* Start Overlay */}
              {uploadStatus === 'idle' && (
                <div style={{
                  position: 'absolute', bottom: 20, left: '50%', transform: 'translateX(-50%)',
                  background: 'rgba(0,0,0,0.8)', padding: '16px 24px', borderRadius: 12,
                  display: 'flex', alignItems: 'center', gap: 16, zIndex: 10, border: '1px solid rgba(255,255,255,0.1)'
                }}>
                  <div style={{display:'flex', alignItems:'center', gap:8, color: '#fff'}}><FileVideo size={20}/>{file.name}</div>
                  <button className="btn" onClick={startUpload} style={{ background: 'var(--accent-blue)', color: '#fff' }}>Run Analysis</button>
                  <button className="btn" onClick={() => setLocalVideoUrl(null)} style={{ background: 'transparent', color: 'var(--text-muted)' }}><XCircle size={20}/></button>
                </div>
              )}

              {/* Processing Overlay UI */}
              {uploadStatus !== 'idle' && uploadStatus !== 'completed' && (
                <div style={{
                  position: 'absolute', top: 0, left: 0, right: 0, bottom: 0,
                  background: 'rgba(0,0,0,0.8)', display: 'flex', flexDirection: 'column',
                  alignItems: 'center', justifyContent: 'center', zIndex: 10, backdropFilter: 'blur(4px)'
                }}>
                  {uploadStatus === 'compressing' && (
                    <div style={{ textAlign: 'center' }}>
                      <Loader className="pulse" size={48} style={{ color: 'var(--accent-blue)', margin: '0 auto 16px' }} />
                      <h3 style={{ color: '#fff' }}>Compressing Video (480p)</h3>
                      <p style={{ color: 'var(--text-muted)' }}>Reducing bitrate for faster upload...</p>
                    </div>
                  )}
                  {uploadStatus === 'uploading' && (
                    <div style={{ width: '80%', maxWidth: 400, textAlign: 'center' }}>
                      <Upload size={48} style={{ color: 'var(--accent-blue)', margin: '0 auto 16px' }} />
                      <h3 style={{ color: '#fff' }}>Uploading... {uploadProgress}%</h3>
                      <div style={{ width: '100%', height: 8, background: '#333', borderRadius: 4, overflow: 'hidden', margin: '16px 0' }}>
                        <div style={{ width: `${uploadProgress}%`, height: '100%', background: 'var(--accent-blue)', transition: 'width 0.3s' }}></div>
                      </div>
                      <button className="btn" onClick={cancelUpload} style={{ background: 'var(--accent-red)' }}><XCircle size={16} style={{marginRight: 8}}/> Cancel</button>
                    </div>
                  )}
                  {uploadStatus === 'processing' && (
                    <div style={{ textAlign: 'center' }}>
                      <Activity className="pulse" size={48} style={{ color: 'var(--accent-yellow)', margin: '0 auto 16px' }} />
                      <h3 style={{ color: '#fff' }}>Processing Video...</h3>
                      <p style={{ color: 'var(--text-muted)' }}>Running ML analysis in background. Please wait.</p>
                    </div>
                  )}
                  {uploadStatus === 'error' && (
                    <div style={{ textAlign: 'center' }}>
                      <AlertTriangle size={48} style={{ color: 'var(--accent-red)', margin: '0 auto 16px' }} />
                      <h3 style={{ color: '#fff' }}>Analysis Failed</h3>
                      <button className="btn" onClick={startUpload} style={{ marginTop: 16 }}><RefreshCw size={16} style={{marginRight: 8}}/> Retry</button>
                    </div>
                  )}
                  {uploadStatus === 'canceled' && (
                    <div style={{ textAlign: 'center' }}>
                      <XCircle size={48} style={{ color: 'var(--text-muted)', margin: '0 auto 16px' }} />
                      <h3 style={{ color: '#fff' }}>Upload Canceled</h3>
                      <button className="btn" onClick={startUpload} style={{ marginTop: 16 }}><RefreshCw size={16} style={{marginRight: 8}}/> Retry</button>
                    </div>
                  )}
                </div>
              )}
            </div>
          ) : (
            <div 
              style={{
                width: '100%', height: '100%', display: 'flex', flexDirection: 'column', 
                alignItems: 'center', justifyContent: 'center',
                border: isDragging ? '2px dashed var(--accent-blue)' : '2px dashed var(--border-glass)',
                borderRadius: 12, transition: 'all 0.3s'
              }}
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
            >
              <Upload size={48} style={{ color: 'var(--text-muted)', marginBottom: 16 }} />
              <h3 style={{ marginBottom: 8 }}>Drag & Drop video file here</h3>
              <p style={{ color: 'var(--text-muted)', marginBottom: 24 }}>Max size: 10MB</p>
              
              <label className="btn">
                Select File
                <input type="file" accept="video/mp4,video/x-m4v,video/*" hidden onChange={handleFileSelect} />
              </label>
            </div>
          )}
          
          {/* Legend */}
          {showHeatmap && results && uploadStatus === 'completed' && (
             <div style={{ marginTop: 12, display: 'flex', gap: 16, alignItems: 'center', justifyContent: 'center' }}>
               <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                 <div style={{ width: 16, height: 16, background: 'hsla(120, 100%, 50%, 0.5)', borderRadius: 4 }}></div>
                 <span style={{ fontSize: 14 }}>Safe</span>
               </div>
               <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                 <div style={{ width: 16, height: 16, background: 'hsla(60, 100%, 50%, 0.5)', borderRadius: 4 }}></div>
                 <span style={{ fontSize: 14 }}>Moderate</span>
               </div>
               <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                 <div style={{ width: 16, height: 16, background: 'hsla(0, 100%, 50%, 0.5)', borderRadius: 4 }}></div>
                 <span style={{ fontSize: 14 }}>High Density</span>
               </div>
             </div>
          )}
        </div>

        {/* Sidebar */}
        <div className="sidebar">
          <div className="glass-panel" style={{ textAlign: 'center' }}>
            <h3 style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <Activity /> Playback Risk Score
            </h3>
            
            <div style={{ position: 'relative', width: 200, height: 200, margin: '0 auto', opacity: results ? 1 : 0.5 }}>
              <svg viewBox="0 0 100 50" style={{ overflow: 'visible' }}>
                <path d="M 10 50 A 40 40 0 0 1 90 50" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="10" strokeLinecap="round"/>
                <path 
                  d="M 10 50 A 40 40 0 0 1 90 50" 
                  fill="none" 
                  stroke={getRiskColor(currentRisk)} 
                  strokeWidth="10" 
                  strokeLinecap="round"
                  strokeDasharray={`${currentRisk / 100 * 125.6} 125.6`}
                  style={{ transition: 'stroke-dasharray 0.3s ease, stroke 0.3s ease' }}
                />
              </svg>
              <div style={{ position: 'absolute', bottom: 0, width: '100%', textAlign: 'center' }}>
                <div style={{ fontSize: 48, fontWeight: 800, color: getRiskColor(currentRisk) }}>
                  {currentRisk}
                </div>
              </div>
            </div>
          </div>

          <div className="glass-panel" style={{ flex: 1, overflowY: 'auto' }}>
            <h3 style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle /> Video Alerts
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {!results ? (
                <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 20 }}>No data available</div>
              ) : results.alerts.length === 0 ? (
                <div style={{ color: 'var(--accent-green)', textAlign: 'center', padding: 20 }}>No high-risk events detected</div>
              ) : (
                results.alerts.map((alert, i) => (
                  <div key={i} className="alert-item critical" style={{ cursor: 'pointer' }} onClick={() => { if(videoRef.current) videoRef.current.currentTime = alert.frame / 20; }}>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                      Time: {(alert.frame / 20).toFixed(1)}s
                    </div>
                    <div style={{ fontWeight: 600 }}>{alert.message}</div>
                    <div style={{ fontSize: 13, marginTop: 4 }}>Risk Score: {alert.risk}</div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Timeline Graph */}
        <div className="glass-panel" style={{ gridColumn: '1 / 3' }}>
          <h3 style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
            <Users size={18} /> Risk Timeline Analysis
          </h3>
          <div style={{ height: 250, opacity: results ? 1 : 0.5 }}>
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={results?.riskTimeline || []}>
                <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                <XAxis 
                  dataKey="time" 
                  stroke="rgba(255,255,255,0.5)" 
                  tick={{fontSize: 10}} 
                  tickFormatter={(val) => (val / 30).toFixed(1) + 's'}
                />
                <YAxis stroke="rgba(255,255,255,0.5)" tick={{fontSize: 10}} domain={[0, 100]} />
                <Tooltip 
                  contentStyle={{ backgroundColor: 'rgba(0,0,0,0.8)', border: 'none', borderRadius: 8 }} 
                  labelFormatter={(val) => `Time: ${(val / 30).toFixed(1)}s`}
                />
                <Line type="monotone" dataKey="risk" stroke="var(--accent-blue)" strokeWidth={3} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </div>

      </div>
    </>
  );
}
