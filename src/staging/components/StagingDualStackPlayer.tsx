/**
 * APEX DIGITAL TV - PHASE 3.3.17
 * Staging Dual-Stack Broadcast Player Component
 * Target: Channel 999 - Apex Staging Pilot HD
 */

import React, { useEffect, useRef, useState, useCallback } from 'react';
import {
  Play,
  Pause,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  Radio,
  RotateCcw,
  AlertTriangle,
  Activity,
  Terminal,
  ShieldCheck,
  ChevronDown,
  ChevronUp,
  Cpu,
  Wifi,
  Sparkles,
  SlidersHorizontal,
  Check,
} from 'lucide-react';
import { DualStackPlaybackController, DEFAULT_DUAL_STACK_CONFIG } from '../player/dualStackController';
import { PlaybackState, PlaybackMode, PlayerMetrics, QualityLevel } from '../player/dualStackTypes';
import { STAGING_CONFIG } from '../config';

interface StagingDualStackPlayerProps {
  className?: string;
  autoPlay?: boolean;
}

export const StagingDualStackPlayer: React.FC<StagingDualStackPlayerProps> = ({
  className = '',
  autoPlay = true,
}) => {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const controllerRef = useRef<DualStackPlaybackController | null>(null);

  const [state, setState] = useState<PlaybackState>('IDLE');
  const [mode, setMode] = useState<PlaybackMode>('HLS_JS');
  const [metrics, setMetrics] = useState<PlayerMetrics>({
    timeToFirstFrameMs: null,
    totalBufferingDurationMs: 0,
    bufferingEventsCount: 0,
    fatalErrorsCount: 0,
    recoveredErrorsCount: 0,
    currentBitrateKbps: 4800,
    currentResolution: '1080p60',
    currentMode: 'HLS_JS',
    recoveryAttempts: 0,
    lastError: null,
    lastStateChangeTimestamp: Date.now(),
    selectedQualityLevel: -1,
    isAutoQuality: true,
  });

  const [levels, setLevels] = useState<QualityLevel[]>([]);
  const [showQualityMenu, setShowQualityMenu] = useState<boolean>(false);
  const [isPlaying, setIsPlaying] = useState<boolean>(autoPlay);
  const [isMuted, setIsMuted] = useState<boolean>(true);
  const [volume, setVolume] = useState<number>(0.8);
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);
  const [showControls, setShowControls] = useState<boolean>(true);
  const [showDiagnostics, setShowDiagnostics] = useState<boolean>(false);
  const controlsTimeoutRef = useRef<NodeJS.Timeout | null>(null);

  // Initialize Controller
  useEffect(() => {
    const video = videoRef.current;
    if (!video) return;

    const hlsEndpoint =
      typeof window !== 'undefined' && window.location.port === '8089'
        ? `http://127.0.0.1:${STAGING_CONFIG.port}/hls/live/channel.m3u8`
        : `/iptv/channel/channel-999.m3u8`;

    const controller = new DualStackPlaybackController({
      channelId: 'apex-999',
      hlsUrl: hlsEndpoint,
      fallbackMp4Url: '/master_broadcast_feed.mp4',
    });

    controllerRef.current = controller;

    const unsubscribe = controller.subscribeStateChange((newState, updatedMetrics) => {
      setState(newState);
      setMode(controller.getMode());
      setMetrics(updatedMetrics);
      setLevels(controller.getLevels());
      if (newState === 'PLAYING') setIsPlaying(true);
      if (newState === 'PAUSED') setIsPlaying(false);
    });

    controller.attachMedia(video);

    return () => {
      unsubscribe();
      controller.teardown();
      controllerRef.current = null;
    };
  }, []);

  // Sync Audio
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
      videoRef.current.volume = volume;
    }
  }, [isMuted, volume]);

  const togglePlay = useCallback(() => {
    if (!videoRef.current) return;
    if (videoRef.current.paused) {
      videoRef.current.play().then(() => setIsPlaying(true)).catch(() => {});
    } else {
      videoRef.current.pause();
      setIsPlaying(false);
    }
  }, []);

  const toggleMute = useCallback(() => {
    setIsMuted(prev => !prev);
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (!containerRef.current) return;
    if (!document.fullscreenElement) {
      containerRef.current.requestFullscreen().then(() => setIsFullscreen(true)).catch(() => {});
    } else {
      document.exitFullscreen().then(() => setIsFullscreen(false)).catch(() => {});
    }
  }, []);

  const handleReconnect = useCallback(() => {
    if (controllerRef.current) {
      controllerRef.current.reconnectToLiveHls();
    }
  }, []);

  // Hide Controls on Idle
  const handleMouseMove = () => {
    setShowControls(true);
    if (controlsTimeoutRef.current) clearTimeout(controlsTimeoutRef.current);
    controlsTimeoutRef.current = setTimeout(() => {
      if (isPlaying && !showDiagnostics) setShowControls(false);
    }, 3500);
  };

  // Keyboard Navigation
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      if (e.key === ' ' || e.key === 'k') {
        e.preventDefault();
        togglePlay();
      } else if (e.key === 'm') {
        e.preventDefault();
        toggleMute();
      } else if (e.key === 'f') {
        e.preventDefault();
        toggleFullscreen();
      } else if (e.key === 'd') {
        e.preventDefault();
        setShowDiagnostics(prev => !prev);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [togglePlay, toggleMute, toggleFullscreen]);

  return (
    <div
      ref={containerRef}
      onMouseMove={handleMouseMove}
      onMouseLeave={() => isPlaying && !showDiagnostics && setShowControls(false)}
      className={`relative w-full aspect-video bg-neutral-950 rounded-lg overflow-hidden border border-neutral-800 shadow-2xl select-none group font-sans ${className}`}
    >
      {/* Underlying Video Surface */}
      <video
        ref={videoRef}
        className="w-full h-full object-contain bg-black"
        playsInline
      />

      {/* Top Left: Broadcast Header Bug */}
      <div className="absolute top-4 left-4 flex items-center gap-2 z-30 pointer-events-none">
        <div className="flex items-center gap-2 bg-neutral-950/90 backdrop-blur-md px-3 py-1.5 rounded border border-neutral-700/80 text-xs">
          <span className="w-2.5 h-2.5 rounded-full bg-red-600 animate-pulse" />
          <span className="font-black text-white tracking-wider">APEX STAGING PILOT</span>
          <span className="text-neutral-500">|</span>
          <span className="text-neutral-300 font-mono font-medium">CH 999 HD</span>
          <span className="text-neutral-500">|</span>
          {mode === 'HLS_JS' && (
            <span className="text-emerald-400 font-semibold tracking-wide text-[11px]">HLS.JS LIVE</span>
          )}
          {mode === 'NATIVE_HLS' && (
            <span className="text-cyan-400 font-semibold tracking-wide text-[11px]">NATIVE HLS</span>
          )}
          {mode === 'MP4_FALLBACK' && (
            <span className="text-amber-400 font-semibold tracking-wide text-[11px]">MP4 BACKUP</span>
          )}
        </div>
      </div>

      {/* Top Right: Status & Diagnostics Toggle */}
      <div className="absolute top-4 right-4 flex items-center gap-2 z-30">
        <div className="hidden sm:flex items-center gap-2 bg-neutral-950/80 backdrop-blur-md px-2.5 py-1 rounded border border-neutral-800 text-xs font-mono text-neutral-300">
          <span className="text-emerald-400 font-semibold">{metrics.currentResolution}</span>
          <span className="text-neutral-600">·</span>
          <span>{(metrics.currentBitrateKbps / 1000).toFixed(1)} Mbps</span>
        </div>

        <button
          onClick={() => setShowDiagnostics(prev => !prev)}
          className={`flex items-center gap-1 text-xs px-2.5 py-1 rounded border transition-colors ${
            showDiagnostics
              ? 'bg-amber-500 text-black border-amber-400 font-semibold'
              : 'bg-neutral-900/90 text-neutral-300 border-neutral-700 hover:text-white'
          }`}
          title="Toggle Diagnostics HUD (Hotkey: D)"
        >
          <Activity className="w-3.5 h-3.5" />
          <span className="hidden sm:inline">HUD</span>
        </button>
      </div>

      {/* Buffering Indicator */}
      {state === 'BUFFERING' && (
        <div className="absolute inset-0 z-35 bg-black/60 backdrop-blur-sm flex flex-col items-center justify-center text-center p-6 animate-fadeIn">
          <div className="w-10 h-10 border-2 border-red-500 border-t-transparent rounded-full animate-spin mb-3" />
          <span className="text-xs font-mono uppercase tracking-widest text-neutral-300">Rebuffering Stream Segment</span>
        </div>
      )}

      {/* Recovery State Overlay */}
      {state === 'RECOVERING' && (
        <div className="absolute inset-0 z-35 bg-neutral-950/85 backdrop-blur-sm flex flex-col items-center justify-center text-center p-6 animate-fadeIn">
          <RotateCcw className="w-10 h-10 text-amber-400 animate-spin mb-3" />
          <h4 className="text-sm font-bold text-white mb-1">RECOVERING MEDIA INGEST</h4>
          <p className="text-xs text-neutral-400 font-mono">Attempt {metrics.recoveryAttempts} of 3</p>
        </div>
      )}

      {/* MP4 Fallback Active Notification Banner */}
      {mode === 'MP4_FALLBACK' && (
        <div className="absolute top-16 left-4 right-4 z-30 max-w-lg bg-neutral-950/90 backdrop-blur-md border border-amber-500/50 rounded p-3 flex items-center justify-between shadow-2xl">
          <div className="flex items-center gap-2 text-xs">
            <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />
            <div>
              <span className="font-semibold text-white block">Operating on Emergency Fallback Media</span>
              <span className="text-[11px] text-neutral-400">{metrics.lastError || 'Live HLS stream dropped or unreachable'}</span>
            </div>
          </div>
          <button
            onClick={handleReconnect}
            className="flex items-center gap-1.5 bg-amber-500 hover:bg-amber-400 text-black text-xs font-semibold px-3 py-1.5 rounded transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Reconnect Live</span>
          </button>
        </div>
      )}

      {/* Diagnostics HUD Panel */}
      {showDiagnostics && (
        <div className="absolute inset-x-4 bottom-20 z-40 bg-neutral-950/95 border border-neutral-700/80 rounded p-4 text-xs font-mono text-neutral-300 backdrop-blur-md shadow-2xl overflow-y-auto max-h-56">
          <div className="flex items-center justify-between pb-2 mb-2 border-b border-neutral-800">
            <div className="flex items-center gap-2 text-amber-400 font-bold">
              <Terminal className="w-4 h-4" />
              <span>CHANNEL 999 PLAYBACK DIAGNOSTICS & TELEMETRY</span>
            </div>
            <button
              onClick={() => setShowDiagnostics(false)}
              className="text-neutral-500 hover:text-white"
            >
              Close
            </button>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[11px] mb-3">
            <div className="bg-neutral-900 p-2 rounded border border-neutral-800">
              <span className="text-neutral-500 block">Current State</span>
              <span className="text-white font-bold">{state}</span>
            </div>
            <div className="bg-neutral-900 p-2 rounded border border-neutral-800">
              <span className="text-neutral-500 block">Playback Mode</span>
              <span className="text-cyan-400 font-bold">{mode}</span>
            </div>
            <div className="bg-neutral-900 p-2 rounded border border-neutral-800">
              <span className="text-neutral-500 block">TTFF (Initial)</span>
              <span className="text-emerald-400 font-bold">
                {metrics.timeToFirstFrameMs !== null ? `${metrics.timeToFirstFrameMs} ms` : 'Measuring...'}
              </span>
            </div>
            <div className="bg-neutral-900 p-2 rounded border border-neutral-800">
              <span className="text-neutral-500 block">Buffer Stalls</span>
              <span className="text-amber-400 font-bold">
                {metrics.bufferingEventsCount} ({metrics.totalBufferingDurationMs} ms)
              </span>
            </div>
          </div>

          <div className="text-[10px] text-neutral-400 space-y-1">
            <div className="flex items-center justify-between">
              <span>HLS Ingest URL:</span>
              <span className="text-neutral-200 truncate max-w-xs">{DEFAULT_DUAL_STACK_CONFIG.hlsUrl}</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Recoveries / Fatal:</span>
              <span className="text-neutral-200">{metrics.recoveredErrorsCount} recovered / {metrics.fatalErrorsCount} fatal</span>
            </div>
            <div className="flex items-center justify-between">
              <span>Last Error Event:</span>
              <span className="text-red-400 truncate max-w-sm">{metrics.lastError || 'None (Operational)'}</span>
            </div>
          </div>
        </div>
      )}

      {/* Television Controls Overlay */}
      <div
        className={`absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-neutral-950 via-neutral-950/80 to-transparent pt-10 pb-4 px-4 transition-opacity duration-300 ${
          showControls || showDiagnostics ? 'opacity-100 pointer-events-auto' : 'opacity-0 pointer-events-none'
        }`}
      >
        <div className="flex items-center justify-between gap-4">
          {/* Left: Play/Pause, Volume */}
          <div className="flex items-center gap-3">
            <button
              onClick={togglePlay}
              className="p-2 text-white hover:text-red-400 transition-colors"
              title={isPlaying ? 'Pause (Space)' : 'Play (Space)'}
            >
              {isPlaying ? <Pause className="w-5 h-5" /> : <Play className="w-5 h-5 fill-white" />}
            </button>

            <div className="flex items-center gap-2">
              <button
                onClick={toggleMute}
                className="p-1.5 text-neutral-300 hover:text-white transition-colors"
                title={isMuted ? 'Unmute (M)' : 'Mute (M)'}
              >
                {isMuted || volume === 0 ? (
                  <VolumeX className="w-4 h-4 text-red-400" />
                ) : (
                  <Volume2 className="w-4 h-4" />
                )}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.05"
                value={isMuted ? 0 : volume}
                onChange={(e) => {
                  const val = parseFloat(e.target.value);
                  setVolume(val);
                  if (val > 0) setIsMuted(false);
                }}
                className="w-16 h-1 bg-neutral-700 rounded appearance-none cursor-pointer accent-red-500"
              />
            </div>
          </div>

          {/* Center: Program Info */}
          <div className="hidden md:flex flex-col items-center text-center">
            <span className="text-xs font-semibold text-white">APEX STAGING PILOT HD · BROADCAST LOOP</span>
            <span className="text-[11px] text-neutral-400">Continuous 24/7 Playout Simulation · Isolated Staging Subsystem</span>
          </div>

          {/* Right: ABR Quality Selector, Fullscreen & Mode Badge */}
          <div className="flex items-center gap-2">
            {mode === 'HLS_JS' && (
              <div className="relative">
                <button
                  onClick={() => setShowQualityMenu(prev => !prev)}
                  className="flex items-center gap-1.5 px-2.5 py-1 bg-neutral-900/90 hover:bg-neutral-800 text-neutral-300 hover:text-white rounded border border-neutral-700 text-xs font-mono transition-colors"
                  title="Select Playback Quality (ABR)"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-amber-400" />
                  <span>
                    {metrics.isAutoQuality
                      ? `Auto (${metrics.currentResolution.split('x')[1] || '720'}p)`
                      : `${metrics.currentResolution.split('x')[1] || '720'}p`}
                  </span>
                  <ChevronDown className="w-3 h-3 text-neutral-400" />
                </button>

                {showQualityMenu && (
                  <div className="absolute right-0 bottom-full mb-2 w-44 bg-neutral-950 border border-neutral-700 rounded shadow-2xl p-1 z-50 text-xs font-mono">
                    <div className="px-2 py-1 text-[10px] text-neutral-400 uppercase tracking-wider font-semibold border-b border-neutral-800">
                      Quality Profile (ABR)
                    </div>
                    <button
                      onClick={() => {
                        controllerRef.current?.setQualityLevel(-1);
                        setShowQualityMenu(false);
                      }}
                      className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-left transition-colors ${
                        metrics.isAutoQuality
                          ? 'bg-amber-500/20 text-amber-400 font-semibold'
                          : 'text-neutral-300 hover:bg-neutral-800'
                      }`}
                    >
                      <span>Auto (Adaptive)</span>
                      {metrics.isAutoQuality && <Check className="w-3 h-3 text-amber-400" />}
                    </button>
                    {levels.map((lvl) => (
                      <button
                        key={lvl.id}
                        onClick={() => {
                          controllerRef.current?.setQualityLevel(lvl.id);
                          setShowQualityMenu(false);
                        }}
                        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded text-left transition-colors ${
                          !metrics.isAutoQuality && metrics.selectedQualityLevel === lvl.id
                            ? 'bg-amber-500/20 text-amber-400 font-semibold'
                            : 'text-neutral-300 hover:bg-neutral-800'
                        }`}
                      >
                        <span>{lvl.label}</span>
                        {!metrics.isAutoQuality && metrics.selectedQualityLevel === lvl.id && (
                          <Check className="w-3 h-3 text-amber-400" />
                        )}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <button
              onClick={toggleFullscreen}
              className="p-2 text-neutral-300 hover:text-white transition-colors"
              title="Toggle Fullscreen (F)"
            >
              {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
