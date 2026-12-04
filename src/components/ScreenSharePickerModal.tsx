'use client';

import React, { useState } from 'react';
import {
  Monitor,
  Globe,
  AppWindow,
  Volume2,
  Mic,
  Video,
  X,
  Play,
  Maximize2,
  ShieldAlert,
} from 'lucide-react';
import { useBroadcast, ScreenShareOptions } from '../context/BroadcastContext';

export const ScreenSharePickerModal: React.FC = () => {
  const {
    isScreenShareModalOpen,
    setIsScreenShareModalOpen,
    setIsLiveStudioOpen,
    startScreenShare,
    stopScreenShare,
    isScreenSharing,
    activeScreenShareOptions,
    screenShareNotice,
    setScreenShareNotice,
  } = useBroadcast();

  const [surfaceType, setSurfaceType] = useState<'monitor' | 'browser' | 'window'>(
    activeScreenShareOptions.surfaceType || 'browser'
  );
  const [resolution, setResolution] = useState<'4k' | '1080p' | '720p'>(
    activeScreenShareOptions.resolution || '1080p'
  );
  const [includeAudio, setIncludeAudio] = useState<boolean>(true);
  const [includeMic, setIncludeMic] = useState<boolean>(false);
  const [routeTo, setRouteTo] = useState<'all' | 'network' | 'switcher' | 'youtube'>('all');
  const [isStarting, setIsStarting] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string | null>(null);

  if (!isScreenShareModalOpen) return null;

  const handleClose = () => {
    setLocalError(null);
    setScreenShareNotice(null);
    setIsScreenShareModalOpen(false);
  };

  const handleStartCapture = async () => {
    setIsStarting(true);
    setLocalError(null);
    try {
      const options: ScreenShareOptions = {
        surfaceType,
        resolution,
        includeAudio,
        includeMic,
        frameRate: 60,
        routeTo,
      };
      const stream = await startScreenShare(options);
      if (stream) {
        setIsScreenShareModalOpen(false);
      }
    } catch (err: any) {
      console.warn('Screen share launch error:', err);
      setLocalError(
        err?.message ||
        'Could not capture requested screen. Allow screen sharing permissions or open Studio in a standalone tab.'
      );
    } finally {
      setIsStarting(false);
    }
  };

  const captureModes = [
    {
      id: 'browser' as const,
      title: 'Browser Tab',
      badge: 'RECOMMENDED FOR MEDIA',
      desc: 'Streams an individual Chrome or Edge tab with tab audio loopback. Prevents showing desktop clutter or notifications.',
      icon: Globe,
      color: 'border-cyan-500 text-cyan-400 bg-cyan-950/20',
      activeColor: 'border-cyan-500 ring-2 ring-cyan-500/50 bg-cyan-950/40',
    },
    {
      id: 'monitor' as const,
      title: 'Entire Screen',
      badge: 'FULL 4K / 1080P DESKTOP',
      desc: 'Broadcasts your whole monitor or multi-display desktop at up to 4K UHD 60fps for presentations and live demos.',
      icon: Monitor,
      color: 'border-blue-500 text-blue-400 bg-blue-950/20',
      activeColor: 'border-blue-500 ring-2 ring-blue-500/50 bg-blue-950/40',
    },
    {
      id: 'window' as const,
      title: 'Application Window',
      badge: 'ISOLATED APP INGEST',
      desc: 'Captures a specific running application window (Slides, Keynote, OBS, DAW) without showing other windows.',
      icon: AppWindow,
      color: 'border-purple-500 text-purple-400 bg-purple-950/20',
      activeColor: 'border-purple-500 ring-2 ring-purple-500/50 bg-purple-950/40',
    },
  ];

  return (
    <div className="fixed inset-0 z-[110] flex items-center justify-center p-4 bg-black/80 backdrop-blur-md animate-fadeIn">
      <div className="relative w-full max-w-3xl bg-[#0f172a] border border-slate-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]">
        {/* Modal Header */}
        <div className="p-4 sm:p-5 bg-[#090d16] border-b border-slate-800 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <div className="w-10 h-10 rounded-xl bg-cyan-500/20 border border-cyan-500/40 flex items-center justify-center text-cyan-400">
              <Monitor className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-base sm:text-lg font-bold text-white flex items-center gap-2">
                <span>Screen Share &amp; Live Display Ingest</span>
                <span className="px-2 py-0.5 rounded text-[10px] font-mono bg-cyan-950 border border-cyan-800 text-cyan-300">
                  4K / 60 FPS READY
                </span>
              </h2>
              <p className="text-xs text-slate-400">
                Select a real screen, window, or browser tab to capture and route to TV Player, Switcher &amp; YouTube.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                handleClose();
                setIsLiveStudioOpen(true);
              }}
              className="px-3 py-1.5 rounded-lg bg-blue-950/80 hover:bg-blue-900 text-blue-200 border border-blue-700/70 text-xs font-bold flex items-center gap-1.5 transition-colors"
              title="Camera input is separate from Screen Share — open Webcam Live Studio"
            >
              <Video className="w-3.5 h-3.5 text-blue-400" />
              <span className="hidden sm:inline">Use Webcam Instead</span>
            </button>
            <button
              type="button"
              onClick={handleClose}
              className="p-2 rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        {/* Modal Content */}
        <div className="p-4 sm:p-6 overflow-y-auto space-y-5 flex-1">
          {/* Surface Type Selection */}
          <div>
            <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block mb-2.5">
              1. Select Screen Capture Surface:
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              {captureModes.map((mode) => {
                const Icon = mode.icon;
                const isSelected = surfaceType === mode.id;
                return (
                  <div
                    key={mode.id}
                    onClick={() => setSurfaceType(mode.id)}
                    className={`p-3.5 rounded-xl border cursor-pointer transition-all flex flex-col justify-between ${
                      isSelected
                        ? mode.activeColor
                        : 'border-slate-800 bg-slate-900/60 hover:border-slate-700 hover:bg-slate-900'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <Icon className={`w-5 h-5 ${isSelected ? 'text-white' : 'text-slate-400'}`} />
                        <span className="text-[9px] font-mono font-bold uppercase tracking-wider px-1.5 py-0.5 rounded bg-black/40 text-slate-300">
                          {mode.badge}
                        </span>
                      </div>
                      <h3 className={`text-xs font-bold ${isSelected ? 'text-white font-black' : 'text-slate-200'}`}>
                        {mode.title}
                      </h3>
                      <p className="text-[11px] text-slate-400 mt-1 leading-snug">
                        {mode.desc}
                      </p>
                    </div>

                    <div className="mt-2.5 pt-2 border-t border-slate-800/60 flex items-center justify-between text-[10px] font-mono">
                      <span className={isSelected ? 'text-cyan-300 font-bold' : 'text-slate-500'}>
                        {isSelected ? '✓ Selected' : 'Click to select'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Capture Parameters: Resolution & Audio Mix */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 pt-2 border-t border-slate-800/80">
            {/* Resolution Selector */}
            <div>
              <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block mb-2">
                2. Resolution &amp; Framerate:
              </label>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { id: '4k', label: '4K UHD', sub: '3840x2160 @ 60' },
                  { id: '1080p', label: '1080p FHD', sub: '1920x1080 @ 60' },
                  { id: '720p', label: '720p HD', sub: '1280x720 @ 60' },
                ].map((res) => (
                  <button
                    key={res.id}
                    type="button"
                    onClick={() => setResolution(res.id as any)}
                    className={`p-2 rounded-xl text-center border transition-all ${
                      resolution === res.id
                        ? 'bg-cyan-950 border-cyan-500 text-cyan-200 ring-1 ring-cyan-500 font-bold'
                        : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white hover:bg-slate-850'
                    }`}
                  >
                    <span className="block text-xs font-bold">{res.label}</span>
                    <span className="block text-[9px] font-mono text-slate-400 mt-0.5">{res.sub}</span>
                  </button>
                ))}
              </div>
            </div>

            {/* Audio Options */}
            <div>
              <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block mb-2">
                3. Audio Channels to Ingest:
              </label>
              <div className="space-y-2">
                <label className="flex items-center justify-between p-2 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition-colors">
                  <div className="flex items-center gap-2">
                    <Volume2 className="w-4 h-4 text-cyan-400" />
                    <span className="text-xs text-slate-200 font-semibold">Include Tab / System Audio</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={includeAudio}
                    onChange={(e) => setIncludeAudio(e.target.checked)}
                    className="w-4 h-4 accent-cyan-500 rounded cursor-pointer"
                  />
                </label>

                <label className="flex items-center justify-between p-2 rounded-xl bg-slate-900 border border-slate-800 cursor-pointer hover:border-slate-700 transition-colors">
                  <div className="flex items-center gap-2">
                    <Mic className="w-4 h-4 text-amber-400" />
                    <span className="text-xs text-slate-200 font-semibold">Include Microphone Voiceover</span>
                  </div>
                  <input
                    type="checkbox"
                    checked={includeMic}
                    onChange={(e) => setIncludeMic(e.target.checked)}
                    className="w-4 h-4 accent-amber-500 rounded cursor-pointer"
                  />
                </label>
              </div>
            </div>
          </div>

          {/* Playout Routing Target */}
          <div className="pt-2 border-t border-slate-800/80">
            <label className="text-xs font-bold text-slate-300 uppercase tracking-wider block mb-2">
              4. Playout Destination &amp; Sync:
            </label>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
              {[
                { id: 'all', label: 'Broadcast All', desc: 'TV + Switcher + YouTube' },
                { id: 'network', label: 'TV Player', desc: 'Main On-Air Feed' },
                { id: 'switcher', label: 'Program Bus', desc: 'Vision Switcher' },
                { id: 'youtube', label: 'YouTube Ingest', desc: 'RTMP Stream' },
              ].map((rt) => (
                <button
                  key={rt.id}
                  type="button"
                  onClick={() => setRouteTo(rt.id as any)}
                  className={`p-2 rounded-xl border text-left transition-all ${
                    routeTo === rt.id
                      ? 'bg-blue-950 border-blue-500 text-blue-200 ring-1 ring-blue-500 font-bold'
                      : 'bg-slate-900 border-slate-800 text-slate-400 hover:text-white hover:bg-slate-850'
                  }`}
                >
                  <span className="block font-bold text-xs">{rt.label}</span>
                  <span className="block text-[9px] font-mono text-slate-400 truncate">{rt.desc}</span>
                </button>
              ))}
            </div>
          </div>

          {/* Real-time Status / Error Notice */}
          {(screenShareNotice || localError) && (
            <div className="p-3 bg-red-950/50 border border-red-700/80 rounded-xl text-xs text-red-100 flex items-start justify-between gap-3 animate-fadeIn">
              <div className="flex items-start gap-2">
                <ShieldAlert className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-red-300">Screen Capture Notice</div>
                  <div className="text-[11px] mt-0.5 text-red-100/90">{localError || screenShareNotice}</div>
                </div>
              </div>
              <a
                href={typeof window !== 'undefined' ? window.location.href : '/'}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 bg-cyan-500 hover:bg-cyan-400 text-black font-bold text-[11px] rounded transition-colors shrink-0 shadow"
              >
                Open in New Tab
              </a>
            </div>
          )}
        </div>

        {/* Modal Footer */}
        <div className="p-4 sm:p-5 bg-[#090d16] border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs font-mono text-slate-400">
            <span className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse" />
            <span>Target: {surfaceType.toUpperCase()} ({resolution.toUpperCase()})</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {isScreenSharing && (
              <button
                type="button"
                onClick={() => {
                  stopScreenShare();
                  handleClose();
                }}
                className="px-4 py-2 bg-red-950 hover:bg-red-900 text-red-200 border border-red-800 rounded-xl text-xs font-bold transition-colors"
              >
                Stop Active Share
              </button>
            )}

            <a
              href={typeof window !== 'undefined' ? window.location.href : '/'}
              target="_blank"
              rel="noopener noreferrer"
              className="px-3.5 py-2 bg-slate-900 hover:bg-slate-800 text-cyan-300 border border-cyan-800/80 rounded-xl text-xs font-semibold transition-colors flex items-center gap-1.5"
              title="Open Book Kaaro TV in a standalone browser tab for unrestricted screen capture"
            >
              <Maximize2 className="w-3.5 h-3.5 text-cyan-400" />
              <span>Open in New Tab</span>
            </a>

            <button
              type="button"
              onClick={handleClose}
              className="px-4 py-2 bg-slate-850 hover:bg-slate-750 text-slate-300 hover:text-white rounded-xl text-xs font-semibold transition-colors border border-slate-800"
            >
              Cancel
            </button>

            <button
              type="button"
              onClick={handleStartCapture}
              disabled={isStarting}
              className="px-6 py-2.5 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-50 text-black font-black text-xs uppercase tracking-wider rounded-xl transition-all shadow-lg shadow-cyan-600/30 flex items-center gap-2"
            >
              <Play className="w-4 h-4 fill-black" />
              <span>{isStarting ? 'Initiating Capture...' : 'Start Screen Transmission'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
