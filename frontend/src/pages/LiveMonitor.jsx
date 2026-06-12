import React, { useState, useEffect, useRef } from 'react';
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer } from 'recharts';
import { Activity, AlertTriangle, Users, Play, Square, Video } from 'lucide-react';
import { io } from 'socket.io-client';
import CrowdDensityHeatmap from '../components/CrowdDensityHeatmap';
import '../index.css';

export default function LiveMonitor() {
  const [metrics, setMetrics] = useState(null);
  const [history, setHistory] = useState([]);
  const [alerts, setAlerts] = useState([]);
  const [isStreaming, setIsStreaming] = useState(false);
  const [showHeatmap, setShowHeatmap] = useState(true);
  const wsRef = useRef(null);
  const sioRef = useRef(null);
  const canvasRef = useRef(null);
  const heatmapDataRef = useRef(null);

  useEffect(() => {
    // Initial fetch of historical alerts
    fetch('http://localhost:8000/alerts')
      .then(res => res.json())
      .then(data => setAlerts(data))
      .catch(err => console.error("Could not fetch alerts", err));

    return () => {
      if (wsRef.current) wsRef.current.close();
      if (sioRef.current) sioRef.current.disconnect();
    };
  }, []);

  const startStream = async () => {
    try {
      await fetch('http://localhost:8000/stream/start', { method: 'POST' });
      setIsStreaming(true);
      
      // Connect WS
      const ws = new WebSocket('ws://localhost:8000/ws');
      ws.onmessage = (event) => {
        const data = JSON.parse(event.data);
        setMetrics(data);
        setHistory(prev => {
          const newHistory = [...prev, { time: new Date().toLocaleTimeString(), ...data }];
          if (newHistory.length > 30) newHistory.shift();
          return newHistory;
        });

        if (data.risk_score > 70) {
          setAlerts(prev => [{
            _id: Date.now().toString(),
            timestamp: new Date().toISOString(),
            level: 'Critical',
            message: 'High risk of stampede detected!',
            risk_score: data.risk_score
          }, ...prev].slice(0, 50));
        }
      };
      wsRef.current = ws;

      // Connect Socket.IO for heatmap
      const sio = io('http://localhost:8000');
      sio.on('heatmap', (data) => {
        heatmapDataRef.current = data.points;
      });
      sioRef.current = sio;
    } catch (e) {
      console.error(e);
    }
  };

  const stopStream = async () => {
    try {
      await fetch('http://localhost:8000/stream/stop', { method: 'POST' });
      setIsStreaming(false);
      if (wsRef.current) wsRef.current.close();
      if (sioRef.current) sioRef.current.disconnect();
      setMetrics(null);
    } catch (e) {
      console.error(e);
    }
  };

  const getRiskColor = (score) => {
    if (score > 70) return 'var(--accent-red)';
    if (score > 30) return 'var(--accent-yellow)';
    return 'var(--accent-green)';
  };

  useEffect(() => {
    let animationFrameId;
    
    const renderHeatmap = () => {
      const canvas = canvasRef.current;
      if (!canvas) {
        animationFrameId = requestAnimationFrame(renderHeatmap);
        return;
      }
      
      const ctx = canvas.getContext('2d');
      if (!showHeatmap || !heatmapDataRef.current) {
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        animationFrameId = requestAnimationFrame(renderHeatmap);
        return;
      }
      
      const points = heatmapDataRef.current;
      
      // Ensure canvas size matches its CSS layout
      const rect = canvas.getBoundingClientRect();
      if (canvas.width !== rect.width || canvas.height !== rect.height) {
         canvas.width = rect.width;
         canvas.height = rect.height;
      }
      
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      
      if (points && points.length > 0) {
        ctx.globalCompositeOperation = 'screen';
        const radius = 60;
        
        points.forEach(pt => {
          const cx = pt.x * canvas.width;
          const cy = pt.y * canvas.height;
          
          const grad = ctx.createRadialGradient(cx, cy, 0, cx, cy, radius);
          grad.addColorStop(0, 'rgba(255, 0, 0, 0.8)');
          grad.addColorStop(0.5, 'rgba(255, 255, 0, 0.4)');
          grad.addColorStop(1, 'rgba(0, 255, 0, 0)');
          
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.arc(cx, cy, radius, 0, 2 * Math.PI);
          ctx.fill();
        });
        
        ctx.globalCompositeOperation = 'source-over';
      }
      
      animationFrameId = requestAnimationFrame(renderHeatmap);
    };

    animationFrameId = requestAnimationFrame(renderHeatmap);
    return () => cancelAnimationFrame(animationFrameId);
  }, [showHeatmap]);

  return (
    <>
      <div className="header">
        <div>
          <h1 className="header-title">Live Stampede Detection</h1>
          <p style={{ color: 'var(--text-muted)' }}>Real-time Crowd Risk Prediction</p>
        </div>
        <div>
          <button className="btn" onClick={() => setShowHeatmap(!showHeatmap)} style={{ marginRight: 8 }}>
            {showHeatmap ? "Hide Heatmap" : "Show Heatmap"}
          </button>
          {!isStreaming ? (
            <button className="btn" onClick={startStream}>
              <Play size={18} style={{ marginRight: 8, verticalAlign: 'middle' }}/> 
              Start Monitor
            </button>
          ) : (
            <button className="btn btn-danger" onClick={stopStream}>
              <Square size={18} style={{ marginRight: 8, verticalAlign: 'middle' }}/> 
              Stop Monitor
            </button>
          )}
        </div>
      </div>

      <div className="dashboard-grid">
        {/* Main Video Stream */}
        <div className={`glass-panel video-container ${metrics?.risk_score > 70 ? 'pulse' : ''}`} style={{ position: 'relative' }}>
          {metrics && metrics.frame ? (
            <>
              <img src={`data:image/jpeg;base64,${metrics.frame}`} alt="Live Feed" style={{ width: '100%', display: 'block' }} />
              <canvas
                ref={canvasRef}
                style={{
                  position: 'absolute',
                  top: 0,
                  left: 0,
                  width: '100%',
                  height: '100%',
                  pointerEvents: 'none'
                }}
              />
            </>
          ) : (
            <div style={{ textAlign: 'center', color: 'var(--text-muted)' }}>
              <Video size={64} style={{ marginBottom: 16, opacity: 0.5 }} />
              <h2>No Stream Active</h2>
              <p>Click 'Start Monitor' to begin</p>
            </div>
          )}
          
          {showHeatmap && metrics && (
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
          
          {metrics && (
            <div style={{
              position: 'absolute',
              top: 16, left: 16,
              background: 'rgba(0,0,0,0.6)',
              backdropFilter: 'blur(8px)',
              padding: '8px 16px',
              borderRadius: 8,
              display: 'flex',
              gap: 16
            }}>
              <div>
                <div style={{ fontSize: 12, color: '#aaa' }}>Live Persons</div>
                <div style={{ fontWeight: 'bold' }}>{metrics.density_count}</div>
              </div>
              <div>
                <div style={{ fontSize: 12, color: '#aaa' }}>Avg Velocity</div>
                <div style={{ fontWeight: 'bold' }}>{metrics.velocity_mean.toFixed(2)}</div>
              </div>
            </div>
          )}
        </div>

        {/* Sidebar - Risk & Alerts */}
        <div className="sidebar">
          <div className="glass-panel" style={{ textAlign: 'center' }}>
            <h3 style={{ marginBottom: 16, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <Activity /> Risk Engine Score
            </h3>
            
            <div style={{ position: 'relative', width: 200, height: 200, margin: '0 auto' }}>
              <svg viewBox="0 0 100 50" style={{ overflow: 'visible' }}>
                <path d="M 10 50 A 40 40 0 0 1 90 50" fill="none" stroke="rgba(255,255,255,0.1)" strokeWidth="10" strokeLinecap="round"/>
                <path 
                  d="M 10 50 A 40 40 0 0 1 90 50" 
                  fill="none" 
                  stroke={getRiskColor(metrics?.risk_score || 0)} 
                  strokeWidth="10" 
                  strokeLinecap="round"
                  strokeDasharray={`${(metrics?.risk_score || 0) / 100 * 125.6} 125.6`}
                  style={{ transition: 'stroke-dasharray 0.5s ease, stroke 0.5s ease' }}
                />
              </svg>
              <div style={{ position: 'absolute', bottom: 0, width: '100%', textAlign: 'center' }}>
                <div style={{ fontSize: 48, fontWeight: 800, color: getRiskColor(metrics?.risk_score || 0) }}>
                  {metrics?.risk_score || 0}
                </div>
                <div style={{ textTransform: 'uppercase', fontSize: 14, fontWeight: 600, color: 'var(--text-muted)' }}>
                  {metrics?.risk_category || 'N/A'}
                </div>
              </div>
            </div>
          </div>

          <div className="glass-panel" style={{ flex: 1, overflowY: 'auto' }}>
            <h3 style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              <AlertTriangle /> Alert History
            </h3>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {alerts.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 20 }}>No active alerts</div>
              ) : alerts.map((alert) => (
                <div key={alert._id} className={`alert-item ${alert.level.toLowerCase()}`}>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>
                    {new Date(alert.timestamp).toLocaleTimeString()}
                  </div>
                  <div style={{ fontWeight: 600 }}>{alert.message}</div>
                  <div style={{ fontSize: 13, marginTop: 4 }}>Risk Score: {alert.risk_score}</div>
                </div>
              ))}
            </div>
          </div>
        </div>

        {/* Crowd Density Heatmap Section */}
        <CrowdDensityHeatmap livePoints={metrics?.heatmap_data} isStreaming={isStreaming} />

        {/* Charts Row */}
        <div className="charts-row">
          <div className="glass-panel">
            <h3 style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Users size={18} /> Density vs Time
            </h3>
            <div style={{ height: 200 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={history}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                  <XAxis dataKey="time" stroke="rgba(255,255,255,0.5)" tick={{fontSize: 10}} />
                  <YAxis stroke="rgba(255,255,255,0.5)" tick={{fontSize: 10}} />
                  <Tooltip contentStyle={{ backgroundColor: 'rgba(0,0,0,0.8)', border: 'none', borderRadius: 8 }} />
                  <Line type="monotone" dataKey="density_count" stroke="var(--accent-blue)" strokeWidth={3} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
          
          <div className="glass-panel">
            <h3 style={{ marginBottom: 16, display: 'flex', alignItems: 'center', gap: 8 }}>
              <Activity size={18} /> Motion Instability
            </h3>
            <div style={{ height: 200 }}>
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={history}>
                  <CartesianGrid strokeDasharray="3 3" stroke="rgba(255,255,255,0.1)" />
                  <XAxis dataKey="time" stroke="rgba(255,255,255,0.5)" tick={{fontSize: 10}} />
                  <YAxis stroke="rgba(255,255,255,0.5)" tick={{fontSize: 10}} />
                  <Tooltip contentStyle={{ backgroundColor: 'rgba(0,0,0,0.8)', border: 'none', borderRadius: 8 }} />
                  <Line type="monotone" dataKey="velocity_variance" stroke="var(--accent-red)" strokeWidth={3} dot={false} isAnimationActive={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>

      </div>
    </>
  );
}
