/**
 * APEX DIGITAL TV — Phase 3.3.19: Channel Continuity Monitor
 * Evaluates playlist freshness, segment delivery cadence, worker health, and operational continuity.
 */

import { ContinuityHealth, ContinuityMetrics } from './opsTypes.js';

export interface ContinuityInputState {
  activeWorker: boolean;
  activeFfmpeg: boolean;
  lastPlaylistUpdateMs: number;
  lastSegmentSequence: number;
  droppedSegments: number;
  queueDepth: number;
  nextProgrammeStartTimeMs: number | null;
  nowMs: number;
  isEmergencySlateActive: boolean;
}

export class ContinuityMonitor {
  private lastMetrics: ContinuityMetrics = {
    health: 'UNKNOWN',
    activeWorker: false,
    activeFfmpeg: false,
    playlistAgeMs: 0,
    lastSegmentSequence: 0,
    droppedSegments: 0,
    queueDepth: 0,
    timeUntilNextProgrammeMs: 0,
    notes: ['Continuity monitor initialized']
  };

  public evaluate(input: ContinuityInputState): ContinuityMetrics {
    const playlistAgeMs = Math.max(0, input.nowMs - input.lastPlaylistUpdateMs);
    const notes: string[] = [];
    let health: ContinuityHealth = 'HEALTHY';

    const timeUntilNextProgrammeMs = input.nextProgrammeStartTimeMs
      ? Math.max(0, input.nextProgrammeStartTimeMs - input.nowMs)
      : 0;

    if (input.isEmergencySlateActive) {
      health = 'DEGRADED';
      notes.push('Emergency slate is currently active on-air');
    }

    if (!input.activeWorker) {
      health = 'CRITICAL';
      notes.push('Staging worker process is inactive or lock expired');
    }

    if (playlistAgeMs > 45000) {
      health = 'CRITICAL';
      notes.push(`Playlist age critical (${Math.round(playlistAgeMs / 1000)}s > 45s threshold)`);
    } else if (playlistAgeMs > 25000) {
      if (health !== 'CRITICAL') health = 'DEGRADED';
      notes.push(`Playlist age degraded (${Math.round(playlistAgeMs / 1000)}s > 25s threshold)`);
    } else if (playlistAgeMs > 10000) {
      if (health !== 'CRITICAL' && health !== 'DEGRADED') health = 'WARNING';
      notes.push(`Playlist lag warning (${Math.round(playlistAgeMs / 1000)}s > 10s threshold)`);
    }

    if (input.droppedSegments > 0) {
      if (health !== 'CRITICAL') health = 'DEGRADED';
      notes.push(`Dropped segments detected: ${input.droppedSegments}`);
    }

    if (input.queueDepth === 0) {
      if (health === 'HEALTHY') health = 'WARNING';
      notes.push('Media queue is empty; channel will underrun after current item');
    }

    if (notes.length === 0) {
      notes.push('All broadcast continuity indicators nominal');
    }

    this.lastMetrics = {
      health,
      activeWorker: input.activeWorker,
      activeFfmpeg: input.activeFfmpeg,
      playlistAgeMs,
      lastSegmentSequence: input.lastSegmentSequence,
      droppedSegments: input.droppedSegments,
      queueDepth: input.queueDepth,
      timeUntilNextProgrammeMs,
      notes
    };

    return this.lastMetrics;
  }

  public getMetrics(): ContinuityMetrics {
    return this.lastMetrics;
  }
}
