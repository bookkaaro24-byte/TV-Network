/**
 * APEX DIGITAL TV - PHASE 3.3.22
 * Broadcast Engine Worker Lifecycle Manager
 * 
 * Implements Section 3 Requirements:
 * - Reliable FFmpeg process lifecycle management & PID tracking
 * - Process ownership and strict channel association
 * - Duplicate process prevention (only 1 active worker per channel)
 * - Graceful startup, SIGTERM with timeout, and SIGKILL shutdown
 * - Process exit monitoring with exit code/signal tracking
 * - Exponential restart backoff & maximum restart limits (prevents infinite restart loops)
 * - Channel degradation and controlled failure escalation
 * - Cross-channel isolation: stopping worker A never terminates worker B
 * - Strict Channel 101 production immunity
 */

import { ChildProcess } from 'child_process';
import { EventEmitter } from 'events';
import { WorkerLifecycleState } from '../workerHealth';

export interface ChannelWorkerDescriptor {
  channelId: string;
  channelNumber: number;
  process?: ChildProcess;
  pid?: number;
  state: WorkerLifecycleState;
  startTime?: number;
  restartHistory: number[]; // Timestamps of recent restarts
  currentBackoffMs: number;
  failureCount: number;
  lastExitCode?: number | null;
  lastExitSignal?: string | null;
  lastErrorReason?: string;
  isDegraded: boolean;
  isEscalated: boolean;
}

export interface LifecycleConfig {
  maxRestartsInWindow: number; // e.g. 3 restarts
  restartWindowMs: number;     // e.g. 60,000 ms
  baseBackoffMs: number;       // e.g. 1,000 ms
  backoffMultiplier: number;   // e.g. 2.0
  maxBackoffMs: number;        // e.g. 30,000 ms
  gracefulShutdownTimeoutMs: number; // e.g. 3,000 ms
}

export const DEFAULT_LIFECYCLE_CONFIG: LifecycleConfig = {
  maxRestartsInWindow: 3,
  restartWindowMs: 60000,
  baseBackoffMs: 1000,
  backoffMultiplier: 2.0,
  maxBackoffMs: 30000,
  gracefulShutdownTimeoutMs: 3000,
};

export class WorkerLifecycleManager extends EventEmitter {
  private workers: Map<string, ChannelWorkerDescriptor> = new Map();
  private config: LifecycleConfig;

  constructor(config: Partial<LifecycleConfig> = {}) {
    super();
    this.config = { ...DEFAULT_LIFECYCLE_CONFIG, ...config };
  }

  /**
   * Registers a channel for lifecycle tracking
   */
  public registerChannel(channelId: string, channelNumber: number): ChannelWorkerDescriptor {
    if (channelNumber === 101 || channelId === 'channel-101' || channelId === 'apex-101') {
      throw new Error(`[WorkerLifecycle] SECURITY VIOLATION: Channel 101 is protected production and cannot be managed by staging lifecycle.`);
    }

    let descriptor = this.workers.get(channelId);
    if (!descriptor) {
      descriptor = {
        channelId,
        channelNumber,
        state: 'STOPPED',
        restartHistory: [],
        currentBackoffMs: this.config.baseBackoffMs,
        failureCount: 0,
        isDegraded: false,
        isEscalated: false,
      };
      this.workers.set(channelId, descriptor);
    }
    return descriptor;
  }

  /**
   * Retrieves worker status for a channel
   */
  public getWorker(channelId: string): ChannelWorkerDescriptor | undefined {
    return this.workers.get(channelId);
  }

  /**
   * Returns all managed channel descriptors
   */
  public getAllWorkers(): ChannelWorkerDescriptor[] {
    return Array.from(this.workers.values());
  }

  /**
   * Associates an active child process with a channel, enforcing duplicate prevention
   */
  public attachProcess(channelId: string, proc: ChildProcess): ChannelWorkerDescriptor {
    const descriptor = this.workers.get(channelId);
    if (!descriptor) {
      throw new Error(`[WorkerLifecycle] Channel ${channelId} not registered in lifecycle manager.`);
    }

    // Duplicate process prevention: If process already active, reject attachment
    if (descriptor.process && !descriptor.process.killed && descriptor.state === 'READY') {
      throw new Error(`[WorkerLifecycle] Duplicate process detected for channel ${channelId}. PID ${descriptor.pid} is already running.`);
    }

    descriptor.process = proc;
    descriptor.pid = proc.pid;
    descriptor.startTime = Date.now();
    descriptor.state = 'STARTING';
    descriptor.lastErrorReason = undefined;

    // Attach exit monitor
    proc.on('exit', (code, signal) => {
      this.handleProcessExit(channelId, code, signal);
    });

    proc.on('error', (err) => {
      this.handleProcessError(channelId, err);
    });

    this.emit('workerStarted', { channelId, pid: proc.pid });
    return descriptor;
  }

  /**
   * Marks a worker as READY once verified healthy (e.g. HLS output verified)
   */
  public markReady(channelId: string): void {
    const descriptor = this.workers.get(channelId);
    if (descriptor) {
      descriptor.state = 'READY';
      // If healthy, reset backoff after a stabilization window
      descriptor.currentBackoffMs = this.config.baseBackoffMs;
      this.emit('workerReady', { channelId });
    }
  }

  /**
   * Handles process exit with exit code and backoff escalation
   */
  public handleProcessExit(channelId: string, code: number | null, signal: string | null): void {
    const descriptor = this.workers.get(channelId);
    if (!descriptor) return;

    descriptor.lastExitCode = code;
    descriptor.lastExitSignal = signal;
    descriptor.process = undefined;
    descriptor.pid = undefined;

    // If graceful shutdown was requested, move to STOPPED
    if (descriptor.state === 'STOPPING') {
      descriptor.state = 'STOPPED';
      this.emit('workerStopped', { channelId, code, signal });
      return;
    }

    // Unexpected exit!
    descriptor.failureCount++;
    const now = Date.now();
    descriptor.restartHistory.push(now);

    // Prune restart history older than window
    const windowStart = now - this.config.restartWindowMs;
    descriptor.restartHistory = descriptor.restartHistory.filter(t => t >= windowStart);

    console.warn(`[WorkerLifecycle] Worker for channel ${channelId} exited unexpectedly (code: ${code}, signal: ${signal}). Restarts in window: ${descriptor.restartHistory.length}/${this.config.maxRestartsInWindow}`);

    // Check if max restart threshold exceeded
    if (descriptor.restartHistory.length > this.config.maxRestartsInWindow) {
      descriptor.state = 'FAILED';
      descriptor.isDegraded = true;
      descriptor.isEscalated = true;
      descriptor.lastErrorReason = `Exceeded maximum restart limit (${this.config.maxRestartsInWindow} within ${this.config.restartWindowMs / 1000}s). Transitioned to FAILED to prevent infinite loop.`;
      
      console.error(`[WorkerLifecycle] ESCALATION: Channel ${channelId} entered FAILED state. Infinite restart loop prevented.`);
      this.emit('workerEscalated', { 
        channelId, 
        reason: descriptor.lastErrorReason,
        restartsInWindow: descriptor.restartHistory.length
      });
      return;
    }

    // Channel enters DEGRADED state and prepares backoff restart
    descriptor.state = 'DEGRADED';
    descriptor.isDegraded = true;
    
    // Calculate exponential backoff
    const nextBackoff = Math.min(
      descriptor.currentBackoffMs * this.config.backoffMultiplier,
      this.config.maxBackoffMs
    );
    descriptor.currentBackoffMs = nextBackoff;

    this.emit('workerDegraded', {
      channelId,
      code,
      signal,
      backoffMs: nextBackoff,
      restartsInWindow: descriptor.restartHistory.length,
    });
  }

  /**
   * Handles process error
   */
  public handleProcessError(channelId: string, err: Error): void {
    const descriptor = this.workers.get(channelId);
    if (!descriptor) return;

    descriptor.lastErrorReason = err.message;
    console.error(`[WorkerLifecycle] Subprocess error on channel ${channelId}:`, err.message);
    this.emit('workerError', { channelId, error: err });
  }

  /**
   * Graceful worker shutdown: SIGTERM -> Bounded timeout -> SIGKILL
   * Isolated: ONLY touches the process for the specified channelId
   */
  public async stopWorker(channelId: string): Promise<boolean> {
    const descriptor = this.workers.get(channelId);
    if (!descriptor || !descriptor.process) {
      if (descriptor) descriptor.state = 'STOPPED';
      return true;
    }

    descriptor.state = 'STOPPING';
    const proc = descriptor.process;

    return new Promise((resolve) => {
      let isExited = false;

      const exitHandler = () => {
        if (!isExited) {
          isExited = true;
          descriptor.process = undefined;
          descriptor.pid = undefined;
          descriptor.state = 'STOPPED';
          resolve(true);
        }
      };

      proc.once('exit', exitHandler);

      // Attempt graceful SIGTERM
      try {
        proc.kill('SIGTERM');
      } catch (err) {
        // Process might already be dead
        exitHandler();
        return;
      }

      // Hard timeout -> SIGKILL
      setTimeout(() => {
        if (!isExited) {
          try {
            console.warn(`[WorkerLifecycle] Channel ${channelId} worker PID ${proc.pid} did not exit in ${this.config.gracefulShutdownTimeoutMs}ms. Sending SIGKILL.`);
            proc.kill('SIGKILL');
          } catch {}
          exitHandler();
        }
      }, this.config.gracefulShutdownTimeoutMs);
    });
  }

  /**
   * Resets channel status back to healthy/idle
   */
  public resetChannelState(channelId: string): void {
    const descriptor = this.workers.get(channelId);
    if (descriptor) {
      descriptor.failureCount = 0;
      descriptor.restartHistory = [];
      descriptor.currentBackoffMs = this.config.baseBackoffMs;
      descriptor.isDegraded = false;
      descriptor.isEscalated = false;
      descriptor.lastErrorReason = undefined;
      descriptor.state = 'STOPPED';
    }
  }
}

export const workerLifecycleManager = new WorkerLifecycleManager();
