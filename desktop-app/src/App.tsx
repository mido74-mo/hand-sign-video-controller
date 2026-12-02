import { useState, useEffect } from 'react';
import CameraTracker from './components/CameraTracker';
import VideoPlayer from './components/VideoPlayer';

function App() {
  const [version, setVersion] = useState<string>('');
  const [cameraActive, setCameraActive] = useState(false);
  const [handsCount, setHandsCount] = useState(0);

  useEffect(() => {
    (async () => {
      if (window.electronAPI) {
        try {
          const v = await window.electronAPI.getVersion();
          setVersion(v);
        } catch {
          setVersion('n/a (browser)');
        }
      }
    })();
  }, []);

  return (
    <div style={{ padding: 0, fontFamily: 'system-ui, sans-serif', height: '100vh', display: 'flex', flexDirection: 'column' }}>
      <header style={{ padding: '12px 24px', borderBottom: '1px solid #e2e8f0', background: '#ffffff', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <h1 style={{ fontSize: 18, margin: 0, display: 'flex', alignItems: 'center', gap: 8 }}>
          🎬 Hand Sign Video Controller
        </h1>
        <div style={{ fontSize: 12, color: '#64748b' }}>
          {version ? `Electron v${version}` : 'Loading...'}
        </div>
      </header>

      <div style={{ flex: 1, overflow: 'hidden', position: 'relative', display: 'flex' }}>
        {/* Left: Camera tracker (60%) */}
        <div style={{ flex: 0.6, borderRight: '1px solid #e2e8f0', overflow: 'hidden' }}>
          <CameraTracker
            config={{
              modelPath: '/models/hand_landmarker.task',
              wasmBasePath: '/models/',
              numHands: 2,
              minDetectionConfidence: 0.5,
              minPresenceConfidence: 0.5,
              minTrackingConfidence: 0.5,
            }}
            onResult={(result) => {
              setHandsCount(result.hands.length);
            }}
            onCameraStatus={(active, error) => {
              setCameraActive(active);
              if (error) {
                console.error('Camera error:', error);
              }
            }}
          />
        </div>

        {/* Right: Video player (40%) */}
        <div style={{ flex: 0.4, overflow: 'hidden' }}>
          <VideoPlayer />
        </div>
      </div>

      <footer style={{ padding: '8px 24px', borderTop: '1px solid #e2e8f0', background: '#f8fafc', fontSize: 12, color: '#64748b', display: 'flex', justifyContent: 'space-between' }}>
        <div>{cameraActive ? '🟢 Camera active' : '⚪ Camera inactive'} &nbsp;•&nbsp; Hands: {handsCount}</div>
        <div>{process.platform}</div>
      </footer>
    </div>
  );
}

export default App;
