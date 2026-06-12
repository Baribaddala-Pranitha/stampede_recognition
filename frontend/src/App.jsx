import React from 'react';
import { BrowserRouter as Router, Routes, Route, Link, useLocation } from 'react-router-dom';
import LiveMonitor from './pages/LiveMonitor';
import VideoAnalysis from './pages/VideoAnalysis';
import { Video, Activity } from 'lucide-react';
import './index.css';

function NavItem({ to, icon: Icon, label }) {
  const location = useLocation();
  const isActive = location.pathname === to;
  return (
    <Link to={to} className={`nav-item ${isActive ? 'active' : ''}`}>
      <Icon size={20} />
      <span>{label}</span>
    </Link>
  );
}

function Navigation() {
  return (
    <nav className="top-nav">
      <div className="nav-brand">
        <Activity size={24} color="var(--accent-blue)" />
        <span style={{ fontWeight: 800, fontSize: 18, background: 'linear-gradient(135deg, #fff, #94a3b8)', WebkitBackgroundClip: 'text', WebkitTextFillColor: 'transparent' }}>
          STAMPEDE GUARD
        </span>
      </div>
      <div className="nav-links">
        <NavItem to="/" icon={Activity} label="Live Monitor" />
        <NavItem to="/analysis" icon={Video} label="Video Analysis" />
      </div>
    </nav>
  );
}

export default function App() {
  return (
    <Router>
      <Navigation />
      <div className="main-content">
        <Routes>
          <Route path="/" element={<LiveMonitor />} />
          <Route path="/analysis" element={<VideoAnalysis />} />
        </Routes>
      </div>
    </Router>
  );
}
