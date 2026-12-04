/**
 * APEX DIGITAL TV — Phase 3.3.19: Channel 999 Operator Control Panel
 * Operational interface for Channel 999 broadcast automation, continuity monitoring,
 * schedule inspection, emergency slate override, and audit event logs.
 */

import React, { useState, useEffect, useCallback } from 'react';
import {
  AlertTriangle,
  Play,
  SkipForward,
  ShieldAlert,
  Clock,
  Radio,
  RefreshCw,
  Calendar,
  Activity,
  ListOrdered
} from 'lucide-react';
import {
  OpsEngineStatus,
  ProgrammeScheduleEntry,
  OpsEventRecord,
  ContinuityHealth
} from '../ops/opsTypes';

export interface StagingOpsPanelProps {
  endpointBase?: string;
  onRefresh?: () => void;
}

export const StagingOpsPanel: React.FC<StagingOpsPanelProps> = ({
  endpointBase = 'http://127.0.0.1:8089',
  onRefresh
}) => {
  const [status, setStatus] = useState<OpsEngineStatus | null>(null);
  const [schedule, setSchedule] = useState<ProgrammeScheduleEntry[]>([]);
  const [queue, setQueue] = useState<ProgrammeScheduleEntry[]>([]);
  const [events, setEvents] = useState<OpsEventRecord[]>([]);
  const [isLoading, setIsLoading] = useState<boolean>(false);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [showSlateConfirm, setShowSlateConfirm] = useState<boolean>(false);

  const fetchStatus = useCallback(async () => {
    try {
      const res = await fetch(`${endpointBase}/api/staging/ops/status`);
      if (res.ok) {
        const data = await res.json();
        setStatus(data);
      }
    } catch {
      // Local development or staging server offline fallback
    }
  }, [endpointBase]);

  const fetchScheduleAndQueue = useCallback(async () => {
    try {
      const res = await fetch(`${endpointBase}/api/staging/ops/schedule`);
      if (res.ok) {
        const data = await res.json();
        setSchedule(data.schedule || []);
        setQueue(data.queue || []);
      }
    } catch {
      // Fallback
    }
  }, [endpointBase]);

  const fetchEvents = useCallback(async () => {
    try {
      const res = await fetch(`${endpointBase}/api/staging/ops/events`);
      if (res.ok) {
        const data = await res.json();
        setEvents(data.events || []);
      }
    } catch {
      // Fallback
    }
  }, [endpointBase]);

  const refreshAll = useCallback(async () => {
    setIsLoading(true);
    await Promise.all([fetchStatus(), fetchScheduleAndQueue(), fetchEvents()]);
    setIsLoading(false);
    if (onRefresh) onRefresh();
  }, [fetchStatus, fetchScheduleAndQueue, fetchEvents, onRefresh]);

  useEffect(() => {
    refreshAll();
    const timer = setInterval(refreshAll, 3000);
    return () => clearInterval(timer);
  }, [refreshAll]);

  const handleSkip = async () => {
    try {
      setActionMessage('Triggering operator programme skip...');
      const res = await fetch(`${endpointBase}/api/staging/ops/skip`, { method: 'POST' });
      if (res.ok) {
        setActionMessage('Programme successfully skipped');
        await refreshAll();
      } else {
        setActionMessage('Failed to skip programme');
      }
    } catch (err: unknown) {
      setActionMessage(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
    setTimeout(() => setActionMessage(null), 4000);
  };

  const handleTriggerEmergencySlate = async () => {
    setShowSlateConfirm(false);
    try {
      setActionMessage('Engaging Emergency Slate failover...');
      const res = await fetch(`${endpointBase}/api/staging/ops/emergency-slate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: 'Operator manual emergency slate cutover' })
      });
      if (res.ok) {
        setActionMessage('Emergency Slate is now ON-AIR');
        await refreshAll();
      } else {
        setActionMessage('Failed to engage emergency slate');
      }
    } catch (err: unknown) {
      setActionMessage(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
    setTimeout(() => setActionMessage(null), 4000);
  };

  const handleResumeSchedule = async () => {
    try {
      setActionMessage('Resuming scheduled broadcast...');
      const res = await fetch(`${endpointBase}/api/staging/ops/resume`, { method: 'POST' });
      if (res.ok) {
        setActionMessage('Scheduled programming resumed');
        await refreshAll();
      } else {
        setActionMessage('Failed to resume schedule');
      }
    } catch (err: unknown) {
      setActionMessage(`Error: ${err instanceof Error ? err.message : String(err)}`);
    }
    setTimeout(() => setActionMessage(null), 4000);
  };

  const getHealthBadge = (health?: ContinuityHealth) => {
    switch (health) {
      case 'HEALTHY':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-emerald-950/80 text-emerald-400 border border-emerald-500/30">HEALTHY</span>;
      case 'WARNING':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-amber-950/80 text-amber-400 border border-amber-500/30">WARNING</span>;
      case 'DEGRADED':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-orange-950/80 text-orange-400 border border-orange-500/30">DEGRADED</span>;
      case 'CRITICAL':
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-rose-950/80 text-rose-400 border border-rose-500/30">CRITICAL</span>;
      default:
        return <span className="px-2 py-0.5 rounded text-xs font-semibold bg-zinc-800 text-zinc-400 border border-zinc-700">STANDBY</span>;
    }
  };

  return (
    <div className="bg-zinc-950 border border-zinc-800 rounded-xl p-5 text-zinc-100 shadow-2xl">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between pb-4 mb-4 border-b border-zinc-800/80 gap-3">
        <div className="flex items-center gap-3">
          <div className="w-3 h-3 rounded-full bg-emerald-500 animate-pulse" />
          <h2 className="text-lg font-bold tracking-wide flex items-center gap-2">
            <Radio className="w-5 h-5 text-indigo-400" />
            CHANNEL 999 OPERATIONS & CONTINUITY CONTROL
          </h2>
          <span className="text-xs px-2 py-0.5 rounded bg-indigo-950/60 text-indigo-300 border border-indigo-700/40">
            Phase 3.3.19
          </span>
        </div>

        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2">
            <span className="text-xs text-zinc-400">Playout Health:</span>
            {getHealthBadge(status?.continuity?.health)}
          </div>
          <button
            onClick={refreshAll}
            disabled={isLoading}
            className="p-1.5 rounded-lg bg-zinc-900 border border-zinc-700 hover:bg-zinc-800 text-zinc-300 transition-colors"
            title="Refresh Operations State"
          >
            <RefreshCw className={`w-4 h-4 ${isLoading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {actionMessage && (
        <div className="mb-4 px-3 py-2 rounded-lg bg-indigo-950/60 border border-indigo-700/50 text-indigo-200 text-xs flex items-center justify-between">
          <span>{actionMessage}</span>
          <button onClick={() => setActionMessage(null)} className="text-zinc-400 hover:text-white">&times;</button>
        </div>
      )}

      {/* Grid: On-Air Status & Continuity Health */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4 mb-5">
        {/* On Air Programme */}
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-lg p-4">
          <div className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2 flex items-center justify-between">
            <span className="flex items-center gap-1.5">
              <Play className="w-3.5 h-3.5 text-emerald-400" /> ON-AIR PROGRAMME
            </span>
            <span className="text-zinc-500">State: {status?.state ?? 'IDLE'}</span>
          </div>

          {status?.activeProgramme ? (
            <div>
              <div className="text-base font-bold text-white mb-1">
                {status.activeProgramme.title}
              </div>
              <p className="text-xs text-zinc-400 mb-2 line-clamp-2">
                {status.activeProgramme.description}
              </p>
              <div className="flex items-center gap-2 text-xs text-zinc-400 mb-3">
                <span className="px-1.5 py-0.5 rounded bg-zinc-800 border border-zinc-700 uppercase">
                  {status.activeProgramme.sourceType}
                </span>
                <span>Duration: {status.activeProgramme.durationSec}s</span>
              </div>
              <div className="w-full bg-zinc-800 h-1.5 rounded-full overflow-hidden">
                <div className="bg-emerald-500 h-full w-2/3 animate-pulse" />
              </div>
            </div>
          ) : status?.isEmergencySlateActive ? (
            <div className="p-3 bg-rose-950/40 border border-rose-800/40 rounded-lg text-rose-300 text-xs">
              <div className="font-bold flex items-center gap-1.5 mb-1">
                <AlertTriangle className="w-4 h-4 text-rose-400" /> EMERGENCY SLATE ACTIVE
              </div>
              Emergency broadcast slate is currently on-air. Normal scheduled programming is suspended.
            </div>
          ) : (
            <div className="text-xs text-zinc-500 italic py-4 text-center">
              No active programme on-air (Channel in Standby)
            </div>
          )}
        </div>

        {/* Next Up Programme */}
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-lg p-4">
          <div className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <Clock className="w-3.5 h-3.5 text-indigo-400" /> NEXT UP
          </div>

          {status?.nextProgramme ? (
            <div>
              <div className="text-sm font-semibold text-zinc-200 mb-1">
                {status.nextProgramme.title}
              </div>
              <p className="text-xs text-zinc-400 mb-2 line-clamp-2">
                {status.nextProgramme.description}
              </p>
              <div className="text-xs text-zinc-500">
                Starts in: {Math.max(0, Math.round((status.continuity.timeUntilNextProgrammeMs || 0) / 1000))}s
              </div>
            </div>
          ) : (
            <div className="text-xs text-zinc-500 italic py-4 text-center">
              No upcoming scheduled programmes in current window
            </div>
          )}
        </div>

        {/* Continuity Metrics & Health */}
        <div className="bg-zinc-900/70 border border-zinc-800 rounded-lg p-4">
          <div className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <Activity className="w-3.5 h-3.5 text-cyan-400" /> CONTINUITY TELEMETRY
          </div>

          <div className="space-y-1.5 text-xs">
            <div className="flex justify-between py-0.5 border-b border-zinc-800">
              <span className="text-zinc-400">Worker Status:</span>
              <span className={status?.continuity?.activeWorker ? 'text-emerald-400 font-medium' : 'text-rose-400 font-medium'}>
                {status?.continuity?.activeWorker ? 'ACTIVE (Lock Held)' : 'OFFLINE'}
              </span>
            </div>
            <div className="flex justify-between py-0.5 border-b border-zinc-800">
              <span className="text-zinc-400">Playlist Age:</span>
              <span className={(status?.continuity?.playlistAgeMs ?? 0) < 15000 ? 'text-emerald-400' : 'text-amber-400'}>
                {Math.round((status?.continuity?.playlistAgeMs ?? 0) / 1000)}s
              </span>
            </div>
            <div className="flex justify-between py-0.5 border-b border-zinc-800">
              <span className="text-zinc-400">Segment Sequence:</span>
              <span className="text-zinc-200 font-mono">#{status?.continuity?.lastSegmentSequence ?? 0}</span>
            </div>
            <div className="flex justify-between py-0.5">
              <span className="text-zinc-400">Queue Depth:</span>
              <span className="text-zinc-200">{queue.length} items</span>
            </div>
          </div>
        </div>
      </div>

      {/* Operator Control Action Bar */}
      <div className="p-3 bg-zinc-900/90 border border-zinc-800 rounded-lg mb-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-zinc-400">OPERATOR OVERRIDES:</span>
          {status?.isEmergencySlateActive ? (
            <button
              onClick={handleResumeSchedule}
              className="px-3 py-1.5 bg-emerald-700 hover:bg-emerald-600 text-white rounded text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm"
            >
              <Play className="w-3.5 h-3.5" /> Resume Schedule
            </button>
          ) : (
            <button
              onClick={() => setShowSlateConfirm(true)}
              className="px-3 py-1.5 bg-rose-700 hover:bg-rose-600 text-white rounded text-xs font-semibold flex items-center gap-1.5 transition-colors shadow-sm"
            >
              <ShieldAlert className="w-3.5 h-3.5" /> Emergency Slate
            </button>
          )}

          <button
            onClick={handleSkip}
            disabled={!status?.activeProgramme}
            className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 disabled:opacity-50 text-zinc-200 rounded text-xs font-medium flex items-center gap-1.5 transition-colors border border-zinc-700"
          >
            <SkipForward className="w-3.5 h-3.5" /> Skip Programme
          </button>
        </div>

        <div className="text-xs text-zinc-500">
          Channel Isolation: Port 8089 (Localhost Only) | Production Port 3000 Unaltered
        </div>
      </div>

      {/* Emergency Slate Safety Confirmation Dialog */}
      {showSlateConfirm && (
        <div className="fixed inset-0 bg-black/80 backdrop-blur-sm z-50 flex items-center justify-center p-4">
          <div className="bg-zinc-900 border border-rose-600/60 rounded-xl p-5 max-w-md w-full shadow-2xl">
            <div className="flex items-center gap-3 text-rose-400 mb-3">
              <AlertTriangle className="w-6 h-6 flex-shrink-0" />
              <h3 className="font-bold text-base text-white">Engage Emergency Slate?</h3>
            </div>
            <p className="text-xs text-zinc-300 mb-4 leading-relaxed">
              This will immediately cut the active broadcast on Channel 999 and display the emergency test slate.
              A discontinuity tag will be signaled to all connected players.
            </p>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setShowSlateConfirm(false)}
                className="px-3 py-1.5 bg-zinc-800 hover:bg-zinc-700 text-zinc-300 rounded text-xs font-medium"
              >
                Cancel
              </button>
              <button
                onClick={handleTriggerEmergencySlate}
                className="px-3 py-1.5 bg-rose-700 hover:bg-rose-600 text-white rounded text-xs font-bold shadow-md"
              >
                Confirm Cutover
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Tabs / Panels: Schedule Queue & Event Log */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Schedule & Queue */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-3">
          <div className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <ListOrdered className="w-3.5 h-3.5 text-indigo-400" /> SCHEDULE QUEUE ({schedule.length} Entries)
          </div>

          <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1">
            {schedule.length === 0 ? (
              <div className="text-xs text-zinc-500 italic py-3 text-center">
                Schedule queue is currently empty
              </div>
            ) : (
              schedule.map(item => (
                <div
                  key={item.id}
                  className={`p-2 rounded border text-xs flex items-center justify-between ${
                    item.status === 'PLAYING'
                      ? 'bg-emerald-950/40 border-emerald-600/40 text-emerald-200'
                      : item.status === 'COMPLETED'
                      ? 'bg-zinc-950/40 border-zinc-800/60 text-zinc-500'
                      : item.status === 'SKIPPED'
                      ? 'bg-amber-950/30 border-amber-800/40 text-amber-300'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-300'
                  }`}
                >
                  <div className="flex items-center gap-2 truncate">
                    <span className="font-mono text-[10px] text-zinc-500">{item.id}</span>
                    <span className="font-medium truncate">{item.title}</span>
                  </div>
                  <div className="flex items-center gap-2 flex-shrink-0">
                    <span className="text-[10px] uppercase text-zinc-400">{item.sourceType}</span>
                    <span className={`px-1.5 py-0.5 rounded text-[10px] font-semibold ${
                      item.status === 'PLAYING' ? 'bg-emerald-900 text-emerald-300' :
                      item.status === 'COMPLETED' ? 'bg-zinc-800 text-zinc-400' :
                      'bg-zinc-800 text-indigo-300'
                    }`}>
                      {item.status}
                    </span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Structured Operational Event Log */}
        <div className="bg-zinc-900/60 border border-zinc-800 rounded-lg p-3">
          <div className="text-xs font-semibold text-zinc-400 uppercase tracking-wider mb-2 flex items-center gap-1.5">
            <Calendar className="w-3.5 h-3.5 text-indigo-400" /> OPERATIONAL EVENT LOG ({events.length})
          </div>

          <div className="max-h-48 overflow-y-auto space-y-1.5 pr-1 font-mono text-[11px]">
            {events.length === 0 ? (
              <div className="text-xs text-zinc-500 italic py-3 text-center font-sans">
                No events recorded yet
              </div>
            ) : (
              events.slice(-15).reverse().map(evt => (
                <div
                  key={evt.eventId}
                  className="p-1.5 rounded bg-zinc-950/80 border border-zinc-800/80 flex items-start gap-2"
                >
                  <span className={`px-1 rounded text-[9px] font-bold ${
                    evt.severity === 'CRITICAL' ? 'bg-rose-950 text-rose-400 border border-rose-800' :
                    evt.severity === 'WARNING' ? 'bg-amber-950 text-amber-400 border border-amber-800' :
                    evt.severity === 'ERROR' ? 'bg-rose-950 text-rose-300' :
                    'bg-zinc-800 text-zinc-400'
                  }`}>
                    {evt.severity}
                  </span>
                  <div className="flex-1 truncate">
                    <span className="text-zinc-500 mr-1.5">
                      {new Date(evt.timestamp).toISOString().substring(11, 19)}
                    </span>
                    <span className="text-zinc-300">{evt.message}</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
