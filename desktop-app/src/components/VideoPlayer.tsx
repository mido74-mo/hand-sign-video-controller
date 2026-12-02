import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  useImperativeHandle,
  forwardRef,
} from 'react';

export type VideoAction =
  | 'play-pause'
  | 'mute-unmute'
  | 'fullscreen'
  | 'seek-forward'
  | 'seek-backward'
  | 'speed-up'
  | 'speed-down'
  | 'volume-up'
  | 'volume-down';

export interface VideoPlayerMethods {
  playPause: () => void;
  muteUnmute: () => void;
  fullscreen: () => void;
  seekForward: (stepSeconds?: number) => void;
  seekBackward: (stepSeconds?: number) => void;
  volumeUp: (step?: number) => void;
  volumeDown: (step?: number) => void;
  rateUp: (step?: number) => void;
  rateDown: (step?: number) => void;
  seekTo: (seconds: number) => void;
  setVolume: (level: number) => void;
  setRate: (rate: number) => void;
  loadVideo: (path: string) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getVolume: () => number;
  getPlaybackRate: () => number;
  isPaused: () => boolean;
}

interface VideoPlayerProps {
  onVideoLoaded?: (path: string) => void;
  onPlaybackStateChange?: (playing: boolean) => void;
}

const VIDEO_EXTENSIONS = ['mp4', 'webm', 'ogg', 'mkv', 'avi', 'mov', 'flv', 'wmv'];

const VideoPlayer = forwardRef<VideoPlayerMethods, VideoPlayerProps>(
  function VideoPlayer({
    onVideoLoaded,
    onPlaybackStateChange,
  }: VideoPlayerProps, ref) {
    const videoRef = useRef<HTMLVideoElement>(null);
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [videoPath, setVideoPath] = useState<string | null>(null);
    const [isPlaying, setIsPlaying] = useState(false);
    const [currentTime, setCurrentTime] = useState(0);
    const [duration, setDuration] = useState(0);
    const [volume, setVolumeState] = useState(1);
    const [playbackRate, setPlaybackRate] = useState(1);
    const [isLoaded, setIsLoaded] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [hover, setHover] = useState(false);

    // --- Video lifecycle ---
    useEffect(() => {
      const video = videoRef.current;
      if (!video) return;

      const handleLoadedMetadata = () => {
        setDuration(video.duration);
        setIsLoaded(true);
        setError(null);
        if (onVideoLoaded && videoPath) {
          onVideoLoaded(videoPath);
        }
      };

      const handleTimeUpdate = () => {
        setCurrentTime(video.currentTime);
      };

      const handlePlay = () => {
        setIsPlaying(true);
        onPlaybackStateChange?.(true);
      };

      const handlePause = () => {
        setIsPlaying(false);
        onPlaybackStateChange?.(false);
      };

      const handleError = () => {
        setError(video.error?.message || 'Unknown video error');
        setIsLoaded(false);
      };

      const handleEnded = () => {
        setIsPlaying(false);
        onPlaybackStateChange?.(false);
      };

      video.addEventListener('loadedmetadata', handleLoadedMetadata);
      video.addEventListener('timeupdate', handleTimeUpdate);
      video.addEventListener('play', handlePlay);
      video.addEventListener('pause', handlePause);
      video.addEventListener('error', handleError);
      video.addEventListener('ended', handleEnded);

      return () => {
        video.removeEventListener('loadedmetadata', handleLoadedMetadata);
        video.removeEventListener('timeupdate', handleTimeUpdate);
        video.removeEventListener('play', handlePlay);
        video.removeEventListener('pause', handlePause);
        video.removeEventListener('error', handleError);
        video.removeEventListener('ended', handleEnded);
      };
    }, [videoPath, onVideoLoaded, onPlaybackStateChange]);

    // --- Actions (used by UI buttons and imperative methods) ---
    const togglePlay = useCallback(() => {
      const video = videoRef.current;
      if (!video) return;
      if (video.paused || video.ended) {
        video.play().catch(() => {});
      } else {
        video.pause();
      }
    }, []);

    const seekTo = useCallback((seconds: number) => {
      const video = videoRef.current;
      if (!video || !video.duration) return;
      video.currentTime = Math.max(0, Math.min(seconds, video.duration));
    }, []);

    const seekByStep = useCallback((stepSeconds: number, direction: 'forward' | 'backward') => {
      const video = videoRef.current;
      if (!video || !video.duration) return;
      const delta = direction === 'forward' ? stepSeconds : -stepSeconds;
      video.currentTime = Math.max(0, Math.min(video.currentTime + delta, video.duration));
    }, []);

    const setVolumeLevel = useCallback((val: number) => {
      const video = videoRef.current;
      if (!video) return;
      video.volume = Math.max(0, Math.min(1, val));
      setVolumeState(video.volume);
    }, []);

    const toggleMute = useCallback(() => {
      const video = videoRef.current;
      if (!video) return;
      video.muted = !video.muted;
    }, []);

    const setRate = useCallback((rate: number) => {
      const video = videoRef.current;
      if (!video) return;
      video.playbackRate = Math.max(0.5, Math.min(2, rate));
      setPlaybackRate(video.playbackRate);
    }, []);

    const toggleFullscreen = useCallback(() => {
      const video = videoRef.current;
      if (!video) return;
      if (!document.fullscreenElement) {
        video.requestFullscreen().catch(() => {});
      } else {
        document.exitFullscreen();
      }
    }, []);

    const loadVideoPath = useCallback((path: string) => {
      setVideoPath(path);
      setError(null);
      setIsLoaded(false);
      const video = videoRef.current;
      if (video) {
        video.src = path;
        video.load();
        video.play().catch(() => {});
      }
    }, []);

    // --- Imperative methods exposed via ref ---
    useImperativeHandle(
      ref,
      () => ({
        playPause: () => {
          const video = videoRef.current;
          if (!video) return;
          if (video.paused || video.ended) {
            video.play().catch(() => {});
          } else {
            video.pause();
          }
        },
        muteUnmute: () => {
          const video = videoRef.current;
          if (!video) return;
          video.muted = !video.muted;
        },
        fullscreen: () => {
          const video = videoRef.current;
          if (!video) return;
          if (!document.fullscreenElement) {
            video.requestFullscreen().catch(() => {});
          } else {
            document.exitFullscreen();
          }
        },
        seekForward: (stepSeconds = 10) => {
          const video = videoRef.current;
          if (!video || !video.duration) return;
          video.currentTime = Math.min(video.currentTime + stepSeconds, video.duration);
        },
        seekBackward: (stepSeconds = 10) => {
          const video = videoRef.current;
          if (!video || !video.duration) return;
          video.currentTime = Math.max(video.currentTime - stepSeconds, 0);
        },
        volumeUp: (step = 0.1) => {
          const video = videoRef.current;
          if (!video) return;
          video.volume = Math.min(video.volume + step, 1);
          video.muted = false;
        },
        volumeDown: (step = 0.1) => {
          const video = videoRef.current;
          if (!video) return;
          video.volume = Math.max(video.volume - step, 0);
          video.muted = false;
        },
        rateUp: (step = 0.25) => {
          const video = videoRef.current;
          if (!video) return;
          video.playbackRate = Math.min(video.playbackRate + step, 2);
        },
        rateDown: (step = 0.25) => {
          const video = videoRef.current;
          if (!video) return;
          video.playbackRate = Math.max(video.playbackRate - step, 0.5);
        },
        seekTo: (seconds: number) => {
          const video = videoRef.current;
          if (!video || !video.duration) return;
          video.currentTime = Math.max(0, Math.min(seconds, video.duration));
        },
        setVolume: (level: number) => {
          const video = videoRef.current;
          if (!video) return;
          video.volume = Math.max(0, Math.min(1, level));
          video.muted = false;
        },
        setRate: (rate: number) => {
          const video = videoRef.current;
          if (!video) return;
          video.playbackRate = Math.max(0.5, Math.min(2, rate));
        },
        loadVideo: (path: string) => {
          setVideoPath(path);
          setError(null);
          setIsLoaded(false);
          const video = videoRef.current;
          if (video) {
            video.src = path;
            video.load();
            video.play().catch(() => {});
          }
        },
        // --- Getters for continuous control engine ---
        getCurrentTime: () => {
          const video = videoRef.current;
          return video ? video.currentTime : 0;
        },
        getDuration: () => {
          const video = videoRef.current;
          return video ? video.duration : 0;
        },
        getVolume: () => {
          const video = videoRef.current;
          return video ? video.volume : 0;
        },
        getPlaybackRate: () => {
          const video = videoRef.current;
          return video ? video.playbackRate : 1;
        },
        isPaused: () => {
          const video = videoRef.current;
          return video ? video.paused : true;
        },
      }),
      []
    );

    const openFileDialog = async () => {
      if (!window.electronAPI) {
        fileInputRef.current?.click();
        return;
      }
      const result = (await window.electronAPI.invoke(
        'video:open-file-dialog'
      )) as { success: boolean; path: string | null };
      if (result.success && result.path) {
        loadVideoPath(result.path);
      }
    };

    const handleFileInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
      const file = e.target.files?.[0];
      if (!file) return;
      const url = URL.createObjectURL(file);
      loadVideoPath(url);
    };

    // --- Format time ---
    const formatTime = (seconds: number) => {
      if (!isFinite(seconds) || seconds < 0) return '0:00';
      const mins = Math.floor(seconds / 60);
      const secs = Math.floor(seconds % 60);
      return `${mins}:${secs.toString().padStart(2, '0')}`;
    };

    // --- Compute progress percentage ---
    const progress = duration > 0 ? (currentTime / duration) * 100 : 0;

    // --- Speed options ---
    const speedOptions = [0.5, 0.75, 1, 1.25, 1.5, 2];

    return (
      <div
        style={{
          width: '100%',
          height: '100%',
          background: '#000',
          display: 'flex',
          flexDirection: 'column',
        }}
        onDragOver={(e) => {
          e.preventDefault();
          setHover(true);
        }}
        onDragLeave={() => setHover(false)}
        onDrop={(e) => {
          e.preventDefault();
          setHover(false);
          const files = e.dataTransfer.files;
          if (files.length > 0) {
            const file = files[0];
            const ext = file.name.split('.').pop()?.toLowerCase();
            if (ext && VIDEO_EXTENSIONS.includes(ext)) {
              const url = URL.createObjectURL(file);
              loadVideoPath(url);
            } else {
              setError('Unsupported file type');
            }
          }
        }}
      >
        {error && (
          <div
            style={{
              position: 'absolute',
              top: 12,
              left: 12,
              padding: '8px 12px',
              background: 'rgba(239, 68, 68, 0.9)',
              color: '#fff',
              borderRadius: 6,
              fontSize: 13,
              zIndex: 10,
              pointerEvents: 'none',
            }}
          >
            {error}
          </div>
        )}

        {/* Video element */}
        <div
          style={{
            flex: 1,
            position: 'relative',
            overflow: 'hidden',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <video
            ref={videoRef}
            autoPlay
            playsInline
            muted
            style={{
              width: '100%',
              height: '100%',
              objectFit: 'contain',
              display: 'block',
            }}
            preload="metadata"
            src={videoPath || undefined}
          />
          {hover && !isLoaded && (
            <div style={{ color: '#94a3b8', fontSize: 13 }}>Drop video file here</div>
          )}
          {!videoPath && (
            <div style={{ color: '#94a3b8', fontSize: 16 }}>
              No video loaded — click "Open File" or drag a video file here
            </div>
          )}
        </div>

        {/* Controls bar */}
        <div
          style={{
            background: 'rgba(0, 0, 0, 0.7)',
            color: '#fff',
            padding: '10px 16px',
            display: 'flex',
            alignItems: 'center',
            gap: 12,
            userSelect: 'none',
          }}
        >
          {/* File open */}
          <button
            onClick={openFileDialog}
            style={{
              padding: '6px 12px',
              borderRadius: 4,
              border: 'none',
              background: '#2563eb',
              color: '#fff',
              fontSize: 13,
              cursor: 'pointer',
            }}
          >
            Open File
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept={VIDEO_EXTENSIONS.join(',')}
            style={{ display: 'none' }}
            onChange={handleFileInputChange}
          />

          {/* Play / Pause */}
          <button
            onClick={togglePlay}
            disabled={!isLoaded}
            style={{
              padding: '8px 14px',
              borderRadius: 4,
              border: 'none',
              background: isPlaying ? '#ef4444' : '#2563eb',
              color: '#fff',
              fontSize: 14,
              cursor: isLoaded ? 'pointer' : 'not-allowed',
            }}
          >
            {isPlaying ? 'Pause' : 'Play'}
          </button>

          {/* Seek bar */}
          <div
            style={{
              flex: 1,
              height: 6,
              background: 'rgba(255, 255, 255, 0.3)',
              borderRadius: 3,
              cursor: 'pointer',
              position: 'relative',
              overflow: 'hidden',
            }}
            onClick={(e) => {
              const rect = e.currentTarget.getBoundingClientRect();
              const clickX = e.clientX - rect.left;
              const percent = clickX / rect.width;
              seekTo(percent * duration);
            }}
          >
            <div
              style={{
                height: '100%',
                background: '#2563eb',
                width: `${progress}%`,
                borderRadius: 3,
              }}
            />
          </div>

          {/* Time */}
          <span style={{ fontSize: 12, minWidth: 70, fontFamily: 'monospace' }}>
            {formatTime(currentTime)} / {formatTime(duration)}
          </span>

          {/* Mute */}
          <button
            onClick={toggleMute}
            style={{
              padding: '6px',
              borderRadius: 4,
              border: 'none',
              background: 'transparent',
              color: '#cbd5e1',
              cursor: 'pointer',
            }}
            title="Mute"
          >
            🔊
          </button>

          {/* Volume */}
          <input
            type="range"
            min="0"
            max="1"
            step="0.05"
            value={volume}
            onChange={(e) => setVolumeLevel(parseFloat(e.target.value))}
            style={{ width: 80, accentColor: '#2563eb' }}
          />

          {/* Speed */}
          <select
            value={playbackRate}
            onChange={(e) => setRate(parseFloat(e.target.value))}
            style={{
              padding: '4px 6px',
              borderRadius: 4,
              border: 'none',
              background: 'rgba(255, 255, 255, 0.1)',
              color: '#fff',
              fontSize: 12,
              cursor: 'pointer',
            }}
          >
            {speedOptions.map((r) => (
              <option key={r} value={r}>
                {r}×
              </option>
            ))}
          </select>

          {/* Seek step buttons */}
          <div style={{ display: 'flex', gap: 4 }}>
            <button
              onClick={() => seekByStep(10, 'backward')}
              disabled={!isLoaded}
              style={{
                padding: '4px 8px',
                borderRadius: 4,
                border: 'none',
                background: 'rgba(255, 255, 255, 0.1)',
                color: '#fff',
                fontSize: 12,
                cursor: isLoaded ? 'pointer' : 'not-allowed',
              }}
            >
              −10s
            </button>
            <button
              onClick={() => seekByStep(10, 'forward')}
              disabled={!isLoaded}
              style={{
                padding: '4px 8px',
                borderRadius: 4,
                border: 'none',
                background: 'rgba(255, 255, 255, 0.1)',
                color: '#fff',
                fontSize: 12,
                cursor: isLoaded ? 'pointer' : 'not-allowed',
              }}
            >
              +10s
            </button>
          </div>

          {/* Fullscreen */}
          <button
            onClick={toggleFullscreen}
            style={{
              padding: '6px',
              borderRadius: 4,
              border: 'none',
              background: 'transparent',
              color: '#cbd5e1',
              cursor: 'pointer',
            }}
            title="Fullscreen"
          >
            ⛶
          </button>
        </div>
      </div>
    );
  }
);

export default VideoPlayer;
