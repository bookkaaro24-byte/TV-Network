/**
 * APEX DIGITAL TV - PHASE 3.3.15
 * Staging Worker Health State Engine & Heartbeat Reporter
 * 
 * Implements Section 6 Requirements:
 * - Six-State Life Cycle: STOPPED | STARTING | READY | DEGRADED | FAILED | STOPPING
 * - A worker must not report READY before valid HLS output is available on disk.
 * - Heartbeat freshness and stalled encode detection (>6s threshold).
 * - Storage availability and disk utilization monitoring.
 * - Structured failure classification.
 */

import fs from 'fs';
import path from 'path';

export type WorkerLifecycleState = 
  | 'STOPPED' 
  | 'STARTING' 
  | 'READY' 
  | 'DEGRADED' 
  | 'FAILED' 
  | 'STOPPING';

export interface WorkerHeartbeatData {
  state: WorkerLifecycleState;
  channelId: string;
  workerPid: number;
  heartbeatTimestamp: number;
  ffmpegStatus: 'idle' | 'encoding' | 'failed' | 'terminated';
  lastSuccessfulSegmentPublication: {
    sequenceNumber: number;
    filename: string;
    timestamp: number;
  } | null;
  lastSuccessfulPlaylistPublication: number;
  playlistFreshnessMs: number;
  storage: {
    mediaDir: string;
    diskUsageBytes: number;
    retainedFilesCount: number;
    status: 'healthy' | 'warning' | 'critical';
  };
  restartCount: number;
  lastFailureClassification: string | null;
  uptimeSeconds: number;
}

export class WorkerHealthMonitor {
  private state: WorkerLifecycleState = 'STOPPED';
  private channelId: string;
  private mediaDir: string;
  private startTime: number = Date.now();
  private restartCount: number = 0;
  private lastFailureClassification: string | null = null;
  private ffmpegStatus: 'idle' | 'encoding' | 'failed' | 'terminated' = 'idle';
  private lastSegmentPublication: { sequenceNumber: number; filename: string; timestamp: number } | null = null;
  private lastPlaylistPublication: number = 0;

  constructor(mediaDir: string, channelId: string = 'apex-999') {
    this.mediaDir = path.resolve(mediaDir);
    this.channelId = channelId;
  }

  public getState(): WorkerLifecycleState {
    this.evaluateDynamicHealth();
    return this.state;
  }

  public setState(newState: WorkerLifecycleState, reason?: string): void {
    if (this.state !== newState) {
      console.log(`[WorkerHealth] Transition state: ${this.state} -> ${newState}${reason ? ` (${reason})` : ''}`);
      this.state = newState;
      if (reason && (newState === 'DEGRADED' || newState === 'FAILED')) {
        this.lastFailureClassification = reason;
      }
    }
  }

  public recordRestart(): void {
    this.restartCount++;
  }

  public setFfmpegStatus(status: 'idle' | 'encoding' | 'failed' | 'terminated'): void {
    this.ffmpegStatus = status;
    if (status === 'failed') {
      this.setState('DEGRADED', 'FFmpeg process failure');
    }
  }

  public recordSegmentPublished(sequenceNumber: number, filename: string): void {
    this.lastSegmentPublication = {
      sequenceNumber,
      filename,
      timestamp: Date.now(),
    };
  }

  public recordPlaylistPublished(): void {
    this.lastPlaylistPublication = Date.now();
    // If we were starting, verify HLS files before transitioning to READY
    if (this.state === 'STARTING') {
      if (this.verifyHlsReadiness()) {
        this.setState('READY', 'Initial HLS playlist and segment published');
      }
    }
  }

  /**
   * Verifies that valid HLS output actually exists on disk before declaring READY
   */
  public verifyHlsReadiness(): boolean {
    const playlistPath = path.join(this.mediaDir, 'playlist.m3u8');
    if (!fs.existsSync(playlistPath)) {
      return false;
    }
    try {
      const content = fs.readFileSync(playlistPath, 'utf8');
      const hasExtm3u = content.includes('#EXTM3U');
      const hasSegment = content.includes('.ts');
      return hasExtm3u && hasSegment;
    } catch {
      return false;
    }
  }

  /**
   * Dynamically evaluates whether the pipeline has stalled or degraded
   */
  private evaluateDynamicHealth(): void {
    if (this.state === 'STOPPED' || this.state === 'STOPPING') {
      return;
    }

    const now = Date.now();

    // Check if playlist has stalled (> 6000ms without update when expected every 2000ms)
    if (this.lastPlaylistPublication > 0) {
      const freshnessMs = now - this.lastPlaylistPublication;
      if (freshnessMs > 6000) {
        if (this.state === 'READY') {
          this.setState('DEGRADED', `Playlist publication stalled (${freshnessMs}ms since last update)`);
        }
      } else if (this.state === 'DEGRADED' && this.ffmpegStatus !== 'failed') {
        // Recover back to READY if freshness is restored
        this.setState('READY', 'Playlist publication recovered');
      }
    }
  }

  /**
   * Calculates storage metrics for the media directory
   */
  public getStorageMetrics(): { diskUsageBytes: number; retainedFilesCount: number; status: 'healthy' | 'warning' | 'critical' } {
    let diskUsageBytes = 0;
    let retainedFilesCount = 0;

    try {
      if (fs.existsSync(this.mediaDir)) {
        const files = fs.readdirSync(this.mediaDir);
        for (const f of files) {
          const filePath = path.join(this.mediaDir, f);
          try {
            const stat = fs.statSync(filePath);
            diskUsageBytes += stat.size;
            if (f.endsWith('.ts') || f.endsWith('.m3u8')) {
              retainedFilesCount++;
            }
          } catch {}
        }
      }
    } catch (err) {
      console.warn('[WorkerHealth] Storage metric evaluation error:', err);
    }

    // Disk status thresholds: > 100MB is warning for staging (budget is 30 segments ~ 22MB)
    let status: 'healthy' | 'warning' | 'critical' = 'healthy';
    if (diskUsageBytes > 200 * 1024 * 1024) {
      status = 'critical';
    } else if (diskUsageBytes > 80 * 1024 * 1024) {
      status = 'warning';
    }

    return { diskUsageBytes, retainedFilesCount, status };
  }

  /**
   * Produces the full diagnostic heartbeat payload
   */
  public getHeartbeat(): WorkerHeartbeatData {
    this.evaluateDynamicHealth();
    const storageMetrics = this.getStorageMetrics();
    const now = Date.now();
    const playlistFreshnessMs = this.lastPlaylistPublication > 0 ? (now - this.lastPlaylistPublication) : -1;

    return {
      state: this.state,
      channelId: this.channelId,
      workerPid: process.pid,
      heartbeatTimestamp: now,
      ffmpegStatus: this.ffmpegStatus,
      lastSuccessfulSegmentPublication: this.lastSegmentPublication,
      lastSuccessfulPlaylistPublication: this.lastPlaylistPublication,
      playlistFreshnessMs,
      storage: {
        mediaDir: this.mediaDir,
        ...storageMetrics,
      },
      restartCount: this.restartCount,
      lastFailureClassification: this.lastFailureClassification,
      uptimeSeconds: Math.floor((now - this.startTime) / 1000),
    };
  }
}
