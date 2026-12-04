'use client';

/**
 * MultiViewMonitorPanel - Multi-Source Multiviewer Production Wall
 * 
 * Provides live, synchronized 6-box / 4-box monitoring of all broadcast inputs:
 * 1. PGM MASTER (ON-AIR) - Live program output with red tally
 * 2. PVW BUS (NEXT) - Staged preview source with green tally
 * 3. SRT INGEST (SPORTS) - Low-latency stadium feed
 * 4. VOD MASTER - Network automated playlist / vault clip
 * 5. LIVE STUDIO (HOST CAM) - Real-time camera or studio anchor feed
 * 6. SCREEN SHARE - Screen capture / analytics slide deck
 * 
 * Includes:
 * - Real video & YouTube playback across all multiview tiles
 * - 1-Click "Assign Video" button on every panel to map VOD, YouTube, Google Drive, or Linear channels
 * - Vision switcher CUT and AUTO (1.0s dissolve) controls
 * - Live SMPTE timecodes and animated audio VU meters
 * - Interactive hover controls to stage to PVW, cut directly to PGM, or assign media
 */

import React, { useState, useEffect } from 'react';
import { useBroadcast, SwitcherOrigin } from '../context/BroadcastContext';
import {
  Layers,
  Zap,
  Volume2,
  SlidersHorizontal,
} from 'lucide-react';
import { SourceAssignmentModal } from './SourceAssignmentModal';
import { UniversalStreamVideo } from './UniversalStreamVideo';
import { ChannelOnAirOverlays } from './ChannelOnAirOverlays';
import { doesAdTargetChannel } from '../utils/adCampaignScheduler';

interface MultiviewSource {
  id: string;
  name: string;
  label: string;
  type: 'pgm' | 'pvw' | 'srt' | 'vod' | 'studio' | 'screen';
  videoUrl: string;
  resolution: string;
  fps: number;
  tally: 'pgm' | 'pvw' | 'standby' | 'live';
  audioLevel: number; // 0-100 VU
}

export const MultiViewMonitorPanel: React.FC = () => {
  const {
    selectedVodProgram,
    activeChannel,
    liveStudioStream,
    isLiveStudioBroadcasting,
    screenShareStream,
    isScreenSharing,
    switcherBus,
    stagePreviewSlot,
    takeProgramSlot,
    assignMultiviewSlot,
    cutSwitcher,
    autoTransitionSwitcher,
    playout,
    onAirGraphic,
    adEngineCountdownSeconds,
    channelLogo,
  } = useBroadcast();

  const [layoutMode, setLayoutMode] = useState<'6-grid' | '4-grid'>('6-grid');
  const [smpteTimecode, setSmpteTimecode] = useState<string>('01:24:38;12');
  const [assignmentModalTarget, setAssignmentModalTarget] = useState<{ id: string; name: string } | null>(null);

  const activePgmId = switcherBus.multiviewProgramSlotId || 'src-srt';
  const activePvwId = switcherBus.multiviewPreviewSlotId || 'src-vod';
  const slots = switcherBus.multiviewSlots;

  // Update SMPTE timecode
  useEffect(() => {
    const timer = setInterval(() => {
      const now = new Date();
      const h = String(now.getHours()).padStart(2, '0');
      const m = String(now.getMinutes()).padStart(2, '0');
      const s = String(now.getSeconds()).padStart(2, '0');
      const f = String(Math.floor(now.getMilliseconds() / 33)).padStart(2, '0');
      setSmpteTimecode(`${h}:${m}:${s};${f}`);
    }, 100);
    return () => clearInterval(timer);
  }, []);

  const pgmSlot = slots[activePgmId] || slots['src-srt'];
  const pvwSlot = slots[activePvwId] || slots['src-vod'];

  const pgmVideoUrl =
    switcherBus.lastOrigin === 'obs' || switcherBus.lastOrigin === 'control_room' || switcherBus.lastOrigin === 'websocket'
      ? switcherBus.programStreamUrl || pgmSlot?.streamUrl || '/master_broadcast_feed.mp4'
      : pgmSlot?.streamUrl || switcherBus.programStreamUrl || '/master_broadcast_feed.mp4';

  const pgmDisplayLabel =
    switcherBus.lastOrigin === 'obs' || switcherBus.lastOrigin === 'control_room' || switcherBus.lastOrigin === 'websocket'
      ? switcherBus.programSceneName || pgmSlot?.label || 'Program Line Cut'
      : pgmSlot?.label || switcherBus.programSceneName || 'Program Line Cut';

  const pvwVideoUrl = pvwSlot?.streamUrl || '/master_broadcast_feed.mp4';

  const sources: MultiviewSource[] = [
    {
      id: 'src-pgm',
      name: 'PGM MASTER (ON-AIR)',
      label: pgmDisplayLabel,
      type: 'pgm',
      videoUrl: pgmVideoUrl,
      resolution: '1080p60',
      fps: 60,
      tally: 'pgm',
      audioLevel: 88,
    },
    {
      id: 'src-pvw',
      name: 'PVW BUS (NEXT)',
      label: pvwSlot?.label || 'Preview Staged Cut',
      type: 'pvw',
      videoUrl: pvwVideoUrl,
      resolution: '1080p30',
      fps: 30,
      tally: 'pvw',
      audioLevel: 68,
    },
    {
      id: 'src-srt',
      name: 'SRT INGEST (SPORTS CAM)',
      label: slots['src-srt']?.label || 'SRT Stadium Feed',
      type: 'srt',
      videoUrl: slots['src-srt']?.streamUrl || '/master_broadcast_feed.mp4',
      resolution: '1080p60',
      fps: 60,
      tally: activePgmId === 'src-srt' ? 'pgm' : activePvwId === 'src-srt' ? 'pvw' : 'live',
      audioLevel: 84,
    },
    {
      id: 'src-vod',
      name: 'VOD MASTER (AUTOMATION)',
      label: selectedVodProgram ? selectedVodProgram.title : (slots['src-vod']?.label || 'VOD Vault Stream'),
      type: 'vod',
      videoUrl: selectedVodProgram?.streamUrl || slots['src-vod']?.streamUrl || '/master_broadcast_feed.mp4',
      resolution: '1080p30',
      fps: 30,
      tally: activePgmId === 'src-vod' ? 'pgm' : activePvwId === 'src-vod' ? 'pvw' : 'standby',
      audioLevel: 72,
    },
    {
      id: 'src-studio',
      name: isLiveStudioBroadcasting ? 'LIVE STUDIO (TRANSMITTING)' : 'LIVE STUDIO (HOST CAM)',
      label: slots['src-studio']?.label || 'Studio Desk Cam',
      type: 'studio',
      videoUrl: slots['src-studio']?.streamUrl || '/api/channels/apex-102/live.m3u8',
      resolution: '1080p30',
      fps: 30,
      tally: activePgmId === 'src-studio' ? 'pgm' : activePvwId === 'src-studio' ? 'pvw' : 'standby',
      audioLevel: 60,
    },
    {
      id: 'src-screen',
      name: 'SCREEN SHARE (DECK/GRAPHICS)',
      label: isScreenSharing ? 'Live Display Capture' : (slots['src-screen']?.label || 'Slide Deck / Analytics'),
      type: 'screen',
      videoUrl: slots['src-screen']?.streamUrl || '/api/channels/apex-101/live.m3u8',
      resolution: '1440p60',
      fps: 60,
      tally: activePgmId === 'src-screen' ? 'pgm' : activePvwId === 'src-screen' ? 'pvw' : 'standby',
      audioLevel: 42,
    },
  ];

  const handleCut = () => {
    cutSwitcher('multiview');
  };

  const handleAutoTransition = () => {
    autoTransitionSwitcher(1000, 'multiview');
  };

  const handleStagePvw = (sourceId: string) => {
    if (sourceId !== 'src-pgm' && sourceId !== 'src-pvw') {
      stagePreviewSlot(sourceId, 'multiview');
    }
  };

  const handleTakePgm = (sourceId: string) => {
    if (sourceId !== 'src-pgm') {
      takeProgramSlot(sourceId, 'multiview');
    }
  };

  const ORIGIN_LABEL: Record<SwitcherOrigin, string> = {
    obs: 'Production Switcher',
    multiview: 'MultiView Wall',
    websocket: 'WebSocket Remote',
    control_room: 'Control Room',
    channel_bar: 'Channel Bar',
    free_tv: 'Free TV Directory',
    hot_switch: 'Hot Switch',
    sse: 'Network Sync',
  };

  return (
    <div className="space-y-4 animate-fadeIn">
      {/* Multiviewer Header Bar */}
      <div className="bg-slate-950 p-4 rounded-xl border border-slate-800 flex flex-col lg:flex-row lg:items-center justify-between gap-3 shadow-lg">
        <div className="flex items-center gap-3 min-w-0">
          <div className="w-9 h-9 rounded-lg bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400 shrink-0">
            <Layers className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-sm font-bold text-white tracking-tight">Broadcast Multi-View Production Wall</h3>
              <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                CH {activeChannel.channelNumber} · PGM: {pgmDisplayLabel} · PVW: {pvwSlot?.label || 'Standby'} · Sync: {ORIGIN_LABEL[switcherBus.lastOrigin]}
              </span>
            </div>
            <p className="text-xs text-slate-400 mt-0.5">
              Unified bi-directional switcher wall synchronized with Production Switcher, WebSocket Remote, Main TV, and YouTube Relay.
            </p>
          </div>
        </div>

        {/* Vision Switcher Controls (CUT / AUTO / Layout) */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={handleCut}
            className="px-4 py-2 bg-red-600 hover:bg-red-500 text-white rounded-lg font-bold text-xs tracking-wider shadow-lg transition-transform active:scale-95 uppercase flex items-center gap-1.5 whitespace-nowrap shrink-0"
            title="Immediate Hard Cut transition"
          >
            <Zap className="w-3.5 h-3.5 fill-white" />
            <span>CUT</span>
          </button>

          <button
            type="button"
            onClick={handleAutoTransition}
            disabled={switcherBus.isTransitioning}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-500 disabled:opacity-60 text-white rounded-lg font-bold text-xs tracking-wider shadow-lg transition-transform active:scale-95 uppercase whitespace-nowrap shrink-0 tabular-nums"
            title="1.0s Smooth Crossfade Dissolve"
          >
            {switcherBus.isTransitioning
              ? `MIXING ${Math.round(switcherBus.tbarProgress * 100)}%`
              : 'AUTO (1.0s)'}
          </button>

          {/* Layout switcher */}
          <div className="flex items-center p-0.5 rounded-lg bg-slate-900 border border-slate-800 text-xs shrink-0">
            <button
              type="button"
              onClick={() => setLayoutMode('6-grid')}
              className={`px-2.5 py-1.5 rounded font-medium text-[11px] whitespace-nowrap shrink-0 ${
                layoutMode === '6-grid' ? 'bg-slate-700 text-white font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              6-Box
            </button>
            <button
              type="button"
              onClick={() => setLayoutMode('4-grid')}
              className={`px-2.5 py-1.5 rounded font-medium text-[11px] whitespace-nowrap shrink-0 ${
                layoutMode === '4-grid' ? 'bg-slate-700 text-white font-bold' : 'text-slate-400 hover:text-white'
              }`}
            >
              4-Box
            </button>
          </div>
        </div>
      </div>

      {/* Multiviewer Grid */}
      <div
        className={`grid gap-4 ${
          layoutMode === '6-grid'
            ? 'grid-cols-1 sm:grid-cols-2 lg:grid-cols-3'
            : 'grid-cols-1 sm:grid-cols-2'
        }`}
      >
        {sources.slice(0, layoutMode === '6-grid' ? 6 : 4).map((src) => {
          const isPgm = src.tally === 'pgm';
          const isPvw = src.tally === 'pvw';
          const slotToConfigure = src.id === 'src-pgm' ? activePgmId : src.id === 'src-pvw' ? activePvwId : src.id;

          const activeScreenCapture =
            (src.id === 'src-screen' ||
              (src.id === 'src-pgm' && activePgmId === 'src-screen') ||
              (src.id === 'src-pvw' && activePvwId === 'src-screen')) &&
            isScreenSharing &&
            screenShareStream
              ? screenShareStream
              : null;

          const activeStudioCapture =
            (src.id === 'src-studio' ||
              (src.id === 'src-pgm' && activePgmId === 'src-studio') ||
              (src.id === 'src-pvw' && activePvwId === 'src-studio')) &&
            liveStudioStream
              ? liveStudioStream
              : null;

          const activeMediaStream = activeScreenCapture || activeStudioCapture;

          return (
            <div
              key={src.id}
              className={`relative rounded-xl overflow-hidden bg-slate-950 border transition-all flex flex-col group ${
                isPgm
                  ? 'border-red-500 ring-2 ring-red-500/60 shadow-xl shadow-red-950/40'
                  : isPvw
                  ? 'border-emerald-500 ring-2 ring-emerald-500/60 shadow-xl shadow-emerald-950/40'
                  : 'border-slate-800 hover:border-slate-700 shadow-md'
              }`}
            >
              {/* Header Tally Ribbon */}
              <div
                className={`px-3 py-1.5 flex items-center justify-between text-xs font-bold border-b ${
                  isPgm
                    ? 'bg-red-950/90 border-red-500/60 text-red-200'
                    : isPvw
                    ? 'bg-emerald-950/90 border-emerald-500/60 text-emerald-200'
                    : 'bg-slate-900 border-slate-800 text-slate-300'
                }`}
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <span className="truncate">{src.name}</span>
                  <span className="text-[10px] font-mono text-slate-400 shrink-0">
                    · {isPgm ? 'ON AIR' : isPvw ? 'PREVIEW' : 'STANDBY'}
                  </span>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setAssignmentModalTarget({
                        id: slotToConfigure,
                        name: src.name,
                      })
                    }
                    className="px-2 py-0.5 rounded text-[10px] font-bold bg-blue-600/30 hover:bg-blue-600 text-blue-200 hover:text-white border border-blue-500/40 flex items-center gap-1 transition-all shadow-sm whitespace-nowrap shrink-0"
                    title={`Assign video, HLS stream, YouTube link, or Free Channel to ${src.name}`}
                  >
                    <SlidersHorizontal className="w-2.5 h-2.5 text-blue-300" />
                    <span>Assign Video</span>
                  </button>
                </div>
              </div>

              {/* Video Viewport */}
              <div className="relative aspect-video w-full bg-black overflow-hidden flex items-center justify-center">
                {(() => {
                  const targetedBreak =
                    isPgm &&
                    playout?.activeAdBreak &&
                    doesAdTargetChannel(playout.activeAdBreak.targetChannelIds, activeChannel.channelId)
                      ? playout.activeAdBreak
                      : null;
                  const targetedGraphic =
                    isPgm &&
                    onAirGraphic?.isActive &&
                    doesAdTargetChannel(onAirGraphic.targetChannelIds, activeChannel.channelId)
                      ? onAirGraphic
                      : null;

                  return (
                    <>
                      <UniversalStreamVideo
                        streamUrl={targetedBreak?.adCreativeUrl || src.videoUrl}
                        mediaStream={targetedBreak ? null : activeMediaStream}
                        muted={true}
                        autoPlay={true}
                        loop={true}
                        objectFit={activeScreenCapture && !targetedBreak ? 'contain' : 'cover'}
                        title={targetedBreak ? targetedBreak.title : src.name}
                        className="w-full h-full"
                      />

                      {targetedBreak && (
                        <div className="absolute top-2 left-2 right-2 z-20 flex items-center justify-between gap-2 pointer-events-none">
                          <span className="px-2 py-0.5 rounded bg-amber-500 text-slate-950 font-black text-[10px] uppercase tracking-wider shadow">
                            AD BREAK · {targetedBreak.advertiser}
                          </span>
                          <span className="px-2 py-0.5 rounded bg-black/80 border border-white/20 text-white font-mono text-[10px] font-bold tabular-nums">
                            {playout.adTimeRemainingSeconds}s
                          </span>
                        </div>
                      )}

                      {channelLogo && isPgm && (
                        <ChannelOnAirOverlays
                          channelLogo={{ ...channelLogo, enabled: false, showClock: false }}
                          channelNumber={activeChannel.channelNumber}
                          callSign={activeChannel.callSign}
                          onAirGraphic={targetedGraphic}
                          adEngineCountdownSeconds={adEngineCountdownSeconds}
                          isMiniPreview
                        />
                      )}
                    </>
                  );
                })()}

                {/* Safe Title Area Overlay Lines (EBU R95) */}
                <div className="absolute inset-3 border border-white/10 pointer-events-none rounded"></div>

                {/* Quick Action Overlay Buttons on Hover */}
                <div className="absolute inset-0 bg-black/65 opacity-0 group-hover:opacity-100 transition-opacity flex items-center justify-center gap-2 p-2 backdrop-blur-[2px] z-20">
                  <button
                    type="button"
                    onClick={() =>
                      setAssignmentModalTarget({
                        id: slotToConfigure,
                        name: src.name,
                      })
                    }
                    className="px-2.5 py-1.5 bg-blue-600 hover:bg-blue-500 text-white rounded-lg text-xs font-bold shadow-lg transition-transform active:scale-95 flex items-center gap-1 whitespace-nowrap"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5" />
                    <span>Assign Video</span>
                  </button>

                  {src.id !== 'src-pgm' && (
                    <button
                      type="button"
                      onClick={() => handleStagePvw(src.id)}
                      className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-bold shadow-lg transition-transform active:scale-95 whitespace-nowrap"
                    >
                      Stage PVW
                    </button>
                  )}
                  {src.id !== 'src-pgm' && (
                    <button
                      type="button"
                      onClick={() => handleTakePgm(src.id)}
                      className="px-2.5 py-1.5 bg-red-600 hover:bg-red-500 text-white rounded-lg text-xs font-bold shadow-lg transition-transform active:scale-95 whitespace-nowrap"
                    >
                      Take PGM
                    </button>
                  )}
                </div>

                {/* Audio Level Meter (Bottom right) */}
                <div className="absolute bottom-2 right-2 flex items-center gap-1.5 bg-black/80 px-2 py-0.5 rounded border border-white/15 z-10 pointer-events-none">
                  <Volume2 className="w-3 h-3 text-slate-400" />
                  <div className="w-14 h-1.5 bg-slate-800 rounded-full overflow-hidden flex">
                    <div
                      className={`h-full rounded-full transition-all duration-100 ${
                        src.audioLevel > 80 ? 'bg-red-500' : src.audioLevel > 60 ? 'bg-amber-400' : 'bg-emerald-400'
                      }`}
                      style={{ width: `${src.audioLevel}%` }}
                    ></div>
                  </div>
                </div>

                {/* SMPTE Timecode Tag (Bottom left) */}
                <div className="absolute bottom-2 left-2 bg-black/80 px-2 py-0.5 rounded border border-white/15 font-mono text-[10px] text-slate-300 z-10 tabular-nums pointer-events-none">
                  {smpteTimecode}
                </div>
              </div>

              {/* Bottom Quick Switch Bar */}
              <div className="px-3 py-2 bg-slate-950 flex items-center justify-between gap-2 text-xs text-slate-400 border-t border-slate-900">
                <span className="font-mono text-[11px] text-slate-300 font-semibold truncate" title={src.label}>
                  {src.label}
                </span>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setAssignmentModalTarget({
                        id: slotToConfigure,
                        name: src.name,
                      })
                    }
                    className="text-[10px] px-2 py-0.5 rounded bg-blue-950 hover:bg-blue-900 text-blue-300 hover:text-white border border-blue-800 font-bold transition-colors whitespace-nowrap"
                  >
                    Change Feed
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStagePvw(src.id)}
                    className="text-[10px] px-2 py-0.5 rounded bg-slate-900 hover:bg-emerald-950/60 text-slate-300 hover:text-emerald-400 border border-slate-800 font-medium transition-colors whitespace-nowrap"
                  >
                    To PVW
                  </button>
                  <button
                    type="button"
                    onClick={() => handleTakePgm(src.id)}
                    className="text-[10px] px-2 py-0.5 rounded bg-slate-900 hover:bg-red-950/60 text-slate-300 hover:text-red-400 border border-slate-800 font-bold transition-colors whitespace-nowrap"
                  >
                    To PGM
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Video Source Assignment Modal */}
      {assignmentModalTarget && (
        <SourceAssignmentModal
          isOpen={true}
          onClose={() => setAssignmentModalTarget(null)}
          targetSourceName={assignmentModalTarget.name}
          onSelectSource={(url, title, _thumb, serverStreamUrl, _progId) => {
            assignMultiviewSlot(assignmentModalTarget.id, url, title, serverStreamUrl);
          }}
        />
      )}
    </div>
  );
};

export default MultiViewMonitorPanel;
