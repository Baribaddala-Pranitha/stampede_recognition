import React, { useState, useEffect, useMemo, useRef } from 'react';
import { SlidersHorizontal, MapPin, Camera, Clock, AlertTriangle, Users, Percent, Flame, Activity } from 'lucide-react';

const ROWS = 8;
const COLS = 8;
const MAX_CELL_CAPACITY = 6; // Maximum capacity per cell for calculation of occupancy %

export default function CrowdDensityHeatmap({ livePoints, isStreaming }) {
  // State for Filters
  const [selectedLocation, setSelectedLocation] = useState('main-concourse');
  const [selectedCamera, setSelectedCamera] = useState('cam-1');
  const [selectedTimeRange, setSelectedTimeRange] = useState('hourly');
  
  // Peak density tracker
  const [peakDensity, setPeakDensity] = useState(12);

  // Hover states for tooltips
  const [hoveredCell, setHoveredCell] = useState(null);
  const [tooltipPos, setTooltipPos] = useState({ x: 0, y: 0 });
  const containerRef = useRef(null);

  // Generate friendly names based on Location
  const locationName = useMemo(() => {
    switch (selectedLocation) {
      case 'main-concourse': return 'Main Concourse';
      case 'north-gate': return 'North Gate';
      case 'south-exit': return 'South Exit';
      case 'plaza-area': return 'Plaza Central';
      default: return 'Main Concourse';
    }
  }, [selectedLocation]);

  const cameraName = useMemo(() => {
    switch (selectedCamera) {
      case 'cam-1': return 'Camera 01 (Live Feed)';
      case 'cam-2': return 'Camera 02 (North Gate)';
      case 'cam-3': return 'Camera 03 (Concourse Center)';
      case 'cam-4': return 'Camera 04 (South Corridor)';
      default: return 'Camera 01';
    }
  }, [selectedCamera]);

  // Initial Grid Initialization
  const initialGrid = useMemo(() => {
    const cells = [];
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        // Determine a logical label
        const letter = String.fromCharCode(65 + r);
        const number = c + 1;
        cells.push({
          id: `${r}-${c}`,
          row: r,
          col: c,
          name: `${locationName} - Zone ${letter}${number}`,
          count: 0,
          occupancy: 0,
          capacity: MAX_CELL_CAPACITY,
          lastUpdated: new Date()
        });
      }
    }
    return cells;
  }, [locationName]);

  const [gridData, setGridData] = useState(initialGrid);

  // Sync / Reset Grid data when Location changes
  useEffect(() => {
    setGridData(initialGrid);
    setPeakDensity(Math.floor(Math.random() * 15) + 12);
  }, [initialGrid]);

  // Handle live WebSocket points
  useEffect(() => {
    const isLiveMode = selectedCamera === 'cam-1' && isStreaming;
    if (!isLiveMode || !livePoints || livePoints.length === 0) return;

    // Reset temporary counts
    const newCounts = Array(ROWS * COLS).fill(0);
    
    livePoints.forEach(pt => {
      // Map x, y normalized (0 to 1) from YOLO to rows and cols
      const colIndex = Math.max(0, Math.min(COLS - 1, Math.floor(pt.x * COLS)));
      const rowIndex = Math.max(0, Math.min(ROWS - 1, Math.floor(pt.y * ROWS)));
      const idx = rowIndex * COLS + colIndex;
      newCounts[idx]++;
    });

    setGridData(prev => {
      return prev.map((cell, idx) => {
        const count = newCounts[idx];
        const prevCount = cell.count;
        
        // Exponential smoothing for fluid and non-choppy transitions
        const smoothedCount = prevCount * 0.3 + count * 0.7;
        const finalCount = parseFloat(smoothedCount.toFixed(1));
        const occupancy = Math.min(100, Math.round((finalCount / cell.capacity) * 100));

        return {
          ...cell,
          count: finalCount,
          occupancy,
          lastUpdated: new Date()
        };
      });
    });
  }, [livePoints, isStreaming, selectedCamera]);

  // Simulation Engine (runs when Live stream is inactive or simulated cameras are filtered)
  useEffect(() => {
    const isLiveMode = selectedCamera === 'cam-1' && isStreaming;
    if (isLiveMode) return;

    // Establish periodic updates
    const interval = setInterval(() => {
      setGridData(prev => {
        // Simulation profiles
        let hotZones = [];
        let baseCount = 0;
        let scaleFactor = 1.0;

        if (selectedCamera === 'cam-1') {
          // Camera 1 (Live stopped, idle state)
          hotZones = [27, 28, 35, 36];
          baseCount = 0.5;
        } else if (selectedCamera === 'cam-2') {
          // Camera 2 (North Gate - High Density)
          hotZones = [3, 4, 11, 12, 19, 20, 59, 60];
          baseCount = 1.5;
        } else if (selectedCamera === 'cam-3') {
          // Camera 3 (Concourse Center - Scattered / Moving)
          hotZones = [8, 17, 26, 35, 44, 53];
          baseCount = 1.0;
        } else if (selectedCamera === 'cam-4') {
          // Camera 4 (South Corridor - Critical crowd bottlenecks)
          hotZones = [24, 25, 26, 32, 33, 34, 40, 41, 42];
          baseCount = 2.2;
        }

        // Apply Time Range factor
        if (selectedTimeRange === 'daily') {
          scaleFactor = 1.4;
        } else if (selectedTimeRange === 'weekly') {
          scaleFactor = 1.8;
        }

        return prev.map((cell, idx) => {
          const isHot = hotZones.includes(idx);
          const rand = Math.random();
          
          let target = baseCount;
          if (isHot) {
            target += rand * 3.5 + 1.5;
          } else {
            target += rand * 1.2;
          }

          target *= scaleFactor;

          // Smooth towards the target
          const nextCount = parseFloat((cell.count * 0.6 + target * 0.4).toFixed(1));
          const finalCount = Math.max(0, Math.min(cell.capacity * 2, nextCount));
          const occupancy = Math.min(100, Math.round((finalCount / cell.capacity) * 100));

          return {
            ...cell,
            count: finalCount,
            occupancy,
            lastUpdated: new Date()
          };
        });
      });
    }, 1200);

    return () => clearInterval(interval);
  }, [selectedCamera, selectedTimeRange, isStreaming]);

  // Compute analytics dynamically based on current gridData
  const analytics = useMemo(() => {
    let totalCount = 0;
    let totalOccupancy = 0;
    let maxOccupancy = -1;
    let busiestCell = null;
    let criticalZones = 0;

    gridData.forEach(cell => {
      totalCount += cell.count;
      totalOccupancy += cell.occupancy;
      if (cell.occupancy > maxOccupancy) {
        maxOccupancy = cell.occupancy;
        busiestCell = cell;
      }
      if (cell.occupancy >= 70) {
        criticalZones++;
      }
    });

    const averageDensity = (totalCount / gridData.length).toFixed(2);
    const overallOccupancy = Math.round(totalOccupancy / gridData.length);
    const totalHeadcount = Math.round(totalCount);

    return {
      averageDensity,
      overallOccupancy,
      totalHeadcount,
      busiestCell: busiestCell ? busiestCell.name.split(' - ')[1] : 'N/A',
      busiestOccupancy: maxOccupancy,
      criticalZones
    };
  }, [gridData]);

  // Keep track of peak density today
  useEffect(() => {
    if (analytics.totalHeadcount > peakDensity) {
      setPeakDensity(analytics.totalHeadcount);
    }
  }, [analytics.totalHeadcount, peakDensity]);

  // Determine cell color from gradient
  const getCellColor = (occupancy) => {
    // Green (0-15%) -> Yellow (15-40%) -> Orange (40-70%) -> Red (70%+)
    if (occupancy >= 70) {
      // Red / Critical
      return {
        background: 'rgba(239, 68, 68, 0.85)',
        border: 'rgba(239, 68, 68, 1)',
        glow: '0 0 12px rgba(239, 68, 68, 0.6)',
        text: '#fff'
      };
    }
    if (occupancy >= 40) {
      // Orange / High
      return {
        background: 'rgba(249, 115, 22, 0.75)',
        border: 'rgba(249, 115, 22, 0.9)',
        glow: '0 0 6px rgba(249, 115, 22, 0.3)',
        text: '#fff'
      };
    }
    if (occupancy >= 15) {
      // Yellow / Moderate
      return {
        background: 'rgba(245, 158, 11, 0.6)',
        border: 'rgba(245, 158, 11, 0.8)',
        glow: 'none',
        text: '#1e293b'
      };
    }
    // Green / Safe
    return {
      background: 'rgba(16, 185, 129, 0.25)',
      border: 'rgba(16, 185, 129, 0.4)',
      glow: 'none',
      text: 'var(--text-muted)'
    };
  };

  // Hover Tooltip Position handler
  const handleMouseMove = (e, cell) => {
    if (containerRef.current) {
      const rect = containerRef.current.getBoundingClientRect();
      setTooltipPos({
        x: e.clientX - rect.left + 15,
        y: e.clientY - rect.top - 70
      });
      setHoveredCell(cell);
    }
  };

  const handleMouseLeave = () => {
    setHoveredCell(null);
  };

  return (
    <div className="glass-panel" style={{ gridColumn: '1 / 3', padding: '24px', display: 'flex', flexDirection: 'column', gap: '20px' }}>
      
      {/* Header & Filter Row */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: '16px', borderBottom: '1px solid var(--border-glass)', paddingBottom: '16px' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '12px' }}>
          <div style={{ background: 'rgba(239, 68, 68, 0.15)', padding: '10px', borderRadius: '12px', display: 'flex', alignItems: 'center', justifyContent: 'center', border: '1px solid rgba(239, 68, 68, 0.3)' }}>
            <Flame className="pulse" color="var(--accent-red)" size={24} />
          </div>
          <div>
            <h2 style={{ fontSize: '20px', fontWeight: 700, letterSpacing: '-0.02em', color: '#fff' }}>Crowd Density Heatmap</h2>
            <p style={{ color: 'var(--text-muted)', fontSize: '13px', marginTop: '2px' }}>Real-time location occupancy & bottleneck prediction</p>
          </div>
        </div>

        {/* Filters */}
        <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', alignItems: 'center' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.03)', padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--border-glass)' }}>
            <MapPin size={14} style={{ color: 'var(--text-muted)' }} />
            <select 
              value={selectedLocation} 
              onChange={(e) => setSelectedLocation(e.target.value)}
              style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '13px', outline: 'none', cursor: 'pointer' }}
            >
              <option value="main-concourse" style={{ background: '#191c29' }}>Main Concourse</option>
              <option value="north-gate" style={{ background: '#191c29' }}>North Gate</option>
              <option value="south-exit" style={{ background: '#191c29' }}>South Exit</option>
              <option value="plaza-area" style={{ background: '#191c29' }}>Plaza Central</option>
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.03)', padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--border-glass)' }}>
            <Camera size={14} style={{ color: 'var(--text-muted)' }} />
            <select 
              value={selectedCamera} 
              onChange={(e) => setSelectedCamera(e.target.value)}
              style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '13px', outline: 'none', cursor: 'pointer' }}
            >
              <option value="cam-1" style={{ background: '#191c29' }}>Camera 01 (Live)</option>
              <option value="cam-2" style={{ background: '#191c29' }}>Camera 02 (Sim)</option>
              <option value="cam-3" style={{ background: '#191c29' }}>Camera 03 (Sim)</option>
              <option value="cam-4" style={{ background: '#191c29' }}>Camera 04 (Sim)</option>
            </select>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '6px', background: 'rgba(255,255,255,0.03)', padding: '6px 12px', borderRadius: '8px', border: '1px solid var(--border-glass)' }}>
            <Clock size={14} style={{ color: 'var(--text-muted)' }} />
            <select 
              value={selectedTimeRange} 
              onChange={(e) => setSelectedTimeRange(e.target.value)}
              style={{ background: 'transparent', border: 'none', color: '#fff', fontSize: '13px', outline: 'none', cursor: 'pointer' }}
            >
              <option value="hourly" style={{ background: '#191c29' }}>Hourly (Live)</option>
              <option value="daily" style={{ background: '#191c29' }}>Daily Aggregate</option>
              <option value="weekly" style={{ background: '#191c29' }}>Weekly Aggregate</option>
            </select>
          </div>
        </div>
      </div>

      {/* Main Content Layout */}
      <div 
        ref={containerRef}
        style={{ 
          position: 'relative', 
          display: 'grid', 
          gridTemplateColumns: '1.8fr 1fr', 
          gap: '24px',
          alignItems: 'stretch'
        }}
        className="heatmap-main-container"
      >
        
        {/* Left Side: Heatmap Grid Panel */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px' }}>
          
          {/* Spatial Grid Board */}
          <div style={{ 
            background: 'rgba(0,0,0,0.25)', 
            border: '1px solid rgba(255,255,255,0.05)',
            borderRadius: '12px', 
            padding: '16px',
            position: 'relative',
            aspectRatio: '4 / 3',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            overflow: 'hidden'
          }}>
            {/* Background Floor Layout Graphic */}
            <div style={{
              position: 'absolute',
              top: 0, left: 0, right: 0, bottom: 0,
              backgroundImage: 'radial-gradient(var(--border-glass) 1px, transparent 1px)',
              backgroundSize: '20px 20px',
              opacity: 0.3,
              pointerEvents: 'none'
            }} />

            {/* Live Indicator Overlay */}
            {selectedCamera === 'cam-1' && isStreaming && (
              <div style={{
                position: 'absolute',
                top: '12px', left: '12px',
                display: 'flex',
                alignItems: 'center',
                gap: '6px',
                background: 'rgba(239, 68, 68, 0.1)',
                border: '1px solid rgba(239, 68, 68, 0.3)',
                padding: '4px 8px',
                borderRadius: '6px',
                zIndex: 5
              }}>
                <div style={{ width: '8px', height: '8px', background: 'var(--accent-red)', borderRadius: '50%' }} className="pulse" />
                <span style={{ fontSize: '11px', fontWeight: 'bold', color: 'var(--accent-red)', letterSpacing: '0.05em' }}>LIVE STREAM SYNC</span>
              </div>
            )}

            {/* Grid Container */}
            <div style={{ 
              display: 'grid', 
              gridTemplateColumns: `repeat(${COLS}, 1fr)`,
              gridTemplateRows: `repeat(${ROWS}, 1fr)`,
              gap: '6px',
              width: '100%',
              height: '100%',
              position: 'relative',
              zIndex: 2
            }}>
              {gridData.map((cell) => {
                const colors = getCellColor(cell.occupancy);
                const isCritical = cell.occupancy >= 70;

                return (
                  <div
                    key={cell.id}
                    onMouseMove={(e) => handleMouseMove(e, cell)}
                    onMouseLeave={handleMouseLeave}
                    style={{
                      background: colors.background,
                      border: `1px solid ${colors.border}`,
                      borderRadius: '6px',
                      boxShadow: colors.glow,
                      transition: 'background 0.5s ease, border-color 0.5s ease, transform 0.2s',
                      cursor: 'pointer',
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      position: 'relative',
                      overflow: 'hidden'
                    }}
                    className={`heatmap-cell ${isCritical ? 'pulse-border' : ''}`}
                  >
                    {/* Exclamation indicator on critical */}
                    {isCritical && (
                      <div style={{
                        position: 'absolute',
                        top: '2px', right: '2px',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                      }}>
                        <AlertTriangle size={10} color="#fff" fill="var(--accent-red)" />
                      </div>
                    )}
                    
                    {/* Small number showing people count if > 0 */}
                    {cell.count > 0 && (
                      <span style={{ 
                        fontSize: '11px', 
                        fontWeight: 700, 
                        color: colors.text,
                        opacity: 0.9
                      }}>
                        {Math.round(cell.count)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          {/* Color Scale Legend */}
          <div style={{ 
            display: 'flex', 
            alignItems: 'center', 
            justifyContent: 'space-between',
            background: 'rgba(255,255,255,0.02)',
            border: '1px solid var(--border-glass)',
            borderRadius: '10px',
            padding: '10px 16px'
          }}>
            <span style={{ fontSize: '12px', color: 'var(--text-muted)', fontWeight: 500 }}>Density Color Scale:</span>
            <div style={{ display: 'flex', gap: '16px', alignItems: 'center' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <div style={{ width: '12px', height: '12px', background: 'rgba(16, 185, 129, 0.25)', border: '1px solid rgba(16, 185, 129, 0.5)', borderRadius: '3px' }} />
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Low (0-15%)</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <div style={{ width: '12px', height: '12px', background: 'rgba(245, 158, 11, 0.6)', border: '1px solid rgba(245, 158, 11, 0.8)', borderRadius: '3px' }} />
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Mod (15-40%)</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <div style={{ width: '12px', height: '12px', background: 'rgba(249, 115, 22, 0.75)', border: '1px solid rgba(249, 115, 22, 0.9)', borderRadius: '3px' }} />
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>High (40-70%)</span>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                <div style={{ width: '12px', height: '12px', background: 'rgba(239, 68, 68, 0.85)', border: '1px solid rgba(239, 68, 68, 1)', borderRadius: '3px' }} className="pulse" />
                <span style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Critical (70%+)</span>
              </div>
            </div>
          </div>
        </div>

        {/* Right Side: Analytics Panel */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', justifyContent: 'space-between' }}>
          
          {/* Card 1: Main Metric Panel */}
          <div style={{
            background: 'linear-gradient(135deg, rgba(25, 28, 41, 0.8), rgba(15, 17, 26, 0.8))',
            border: '1px solid var(--border-glass)',
            borderRadius: '12px',
            padding: '16px',
            display: 'flex',
            flexDirection: 'column',
            gap: '16px',
            flex: 1
          }}>
            <h3 style={{ fontSize: '14px', fontWeight: 600, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '8px', borderBottom: '1px solid rgba(255,255,255,0.05)', paddingBottom: '10px' }}>
              <Activity size={16} color="var(--accent-blue)" /> Key Metrics Summary
            </h3>

            {/* Metric Row 1: Average Density */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Current Average Density</div>
                <div style={{ fontSize: '20px', fontWeight: 700, color: '#fff', marginTop: '2px' }}>
                  {analytics.averageDensity} <span style={{ fontSize: '12px', fontWeight: 'normal', color: 'var(--text-muted)' }}>ppl/cell</span>
                </div>
              </div>
              <div style={{ background: 'rgba(59, 130, 246, 0.1)', padding: '8px', borderRadius: '8px' }}>
                <Users size={18} color="var(--accent-blue)" />
              </div>
            </div>

            {/* Metric Row 2: Occupancy Rate */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Occupancy Rate</div>
                <div style={{ fontSize: '20px', fontWeight: 700, color: '#fff', marginTop: '2px' }}>
                  {analytics.overallOccupancy}%
                </div>
              </div>
              <div style={{ background: 'rgba(16, 185, 129, 0.1)', padding: '8px', borderRadius: '8px' }}>
                <Percent size={18} color="var(--accent-green)" />
              </div>
            </div>

            {/* Metric Row 3: Peak Headcount */}
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <div>
                <div style={{ fontSize: '12px', color: 'var(--text-muted)' }}>Peak Density Today</div>
                <div style={{ fontSize: '20px', fontWeight: 700, color: '#fff', marginTop: '2px' }}>
                  {peakDensity} <span style={{ fontSize: '12px', fontWeight: 'normal', color: 'var(--text-muted)' }}>Persons</span>
                </div>
              </div>
              <div style={{ background: 'rgba(245, 158, 11, 0.1)', padding: '8px', borderRadius: '8px' }}>
                <Flame size={18} color="var(--accent-yellow)" />
              </div>
            </div>

            {/* Metric Row 4: Busiest Area */}
            <div style={{ borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '12px', display: 'flex', flexDirection: 'column', gap: '4px' }}>
              <div style={{ fontSize: '11px', color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Most Crowded Area</div>
              <div style={{ fontSize: '14px', fontWeight: 600, color: '#fff' }}>
                {analytics.busiestCell}
              </div>
              <div style={{ fontSize: '12px', color: analytics.busiestOccupancy >= 70 ? 'var(--accent-red)' : 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: '4px' }}>
                <span style={{ display: 'inline-block', width: '6px', height: '6px', borderRadius: '50%', background: analytics.busiestOccupancy >= 70 ? 'var(--accent-red)' : 'var(--accent-green)' }} />
                Peak Cell Occupancy: {analytics.busiestOccupancy}%
              </div>
            </div>
          </div>

          {/* Card 2: Risk / Alert Status Panel */}
          <div style={{
            background: analytics.criticalZones > 0 ? 'rgba(239, 68, 68, 0.08)' : 'rgba(255,255,255,0.02)',
            border: analytics.criticalZones > 0 ? '1px solid rgba(239, 68, 68, 0.25)' : '1px solid var(--border-glass)',
            borderRadius: '12px',
            padding: '16px',
            display: 'flex',
            alignItems: 'center',
            gap: '12px'
          }}>
            {analytics.criticalZones > 0 ? (
              <>
                <div style={{ background: 'rgba(239, 68, 68, 0.2)', padding: '10px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }} className="pulse">
                  <AlertTriangle color="var(--accent-red)" size={20} />
                </div>
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--accent-red)' }}>
                    {analytics.criticalZones} Active Alerts
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    Bottlenecks detected. Dispatch team.
                  </div>
                </div>
              </>
            ) : (
              <>
                <div style={{ background: 'rgba(16, 185, 129, 0.15)', padding: '10px', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <Activity color="var(--accent-green)" size={20} />
                </div>
                <div>
                  <div style={{ fontSize: '14px', fontWeight: 700, color: 'var(--accent-green)' }}>
                    All Zones Stable
                  </div>
                  <div style={{ fontSize: '11px', color: 'var(--text-muted)', marginTop: '2px' }}>
                    No critical density limits exceeded.
                  </div>
                </div>
              </>
            )}
          </div>
        </div>

        {/* Hover Tooltip Overlay (Portal-like absolute overlay inside local container) */}
        {hoveredCell && (
          <div style={{
            position: 'absolute',
            left: `${tooltipPos.x}px`,
            top: `${tooltipPos.y}px`,
            background: 'rgba(15, 17, 26, 0.95)',
            border: '1px solid rgba(255,255,255,0.15)',
            borderRadius: '10px',
            padding: '12px',
            pointerEvents: 'none',
            zIndex: 100,
            boxShadow: '0 8px 24px rgba(0,0,0,0.5)',
            backdropFilter: 'blur(8px)',
            width: '220px',
            display: 'flex',
            flexDirection: 'column',
            gap: '8px'
          }}>
            <div style={{ fontSize: '13px', fontWeight: 700, color: '#fff', borderBottom: '1px solid rgba(255,255,255,0.1)', paddingBottom: '6px', textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>
              {hoveredCell.name}
            </div>
            
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px' }}>
              <span style={{ color: 'var(--text-muted)' }}>Crowd Count:</span>
              <span style={{ color: '#fff', fontWeight: 600 }}>{Math.round(hoveredCell.count)} Persons</span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '11px', alignItems: 'center' }}>
              <span style={{ color: 'var(--text-muted)' }}>Occupancy Rate:</span>
              <span style={{ 
                color: hoveredCell.occupancy >= 70 ? 'var(--accent-red)' : hoveredCell.occupancy >= 40 ? 'rgba(249, 115, 22, 1)' : 'var(--accent-green)',
                fontWeight: 'bold',
                display: 'flex',
                alignItems: 'center',
                gap: '4px'
              }}>
                {hoveredCell.occupancy}%
                {hoveredCell.occupancy >= 70 && <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--accent-red)' }} className="pulse" />}
              </span>
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '10px', color: 'var(--text-muted)', borderTop: '1px solid rgba(255,255,255,0.05)', paddingTop: '6px', marginTop: '2px' }}>
              <span>Last updated:</span>
              <span>{hoveredCell.lastUpdated.toLocaleTimeString()}</span>
            </div>
          </div>
        )}

      </div>
    </div>
  );
}
