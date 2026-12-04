/**
 * APEX DIGITAL TV — Phase 3.3.19: Staging Channel Operations Engine
 * 12-state channel operations controller for Channel 999 with automated scheduling,
 * programme transitions, discontinuity signaling, emergency slate failover, and bounded retry recovery.
 */

import {
  ChannelOpsState,
  OpsEngineStatus,
  ProgrammeScheduleEntry,
  SourceType,
  TransitionEvent,
  TransitionType
} from './opsTypes.js';
import { IClock, SystemClock } from './stagingClock.js';
import { ScheduleEngine } from './scheduleEngine.js';
import { MediaQueue } from './mediaQueue.js';
import { ContinuityMonitor } from './continuityMonitor.js';
import { OpsEventLogger } from './eventLogger.js';

export const VALID_OPS_TRANSITIONS: Record<ChannelOpsState, ChannelOpsState[]> = {
  IDLE: ['INITIALIZING', 'FAILED'],
  INITIALIZING: ['READY', 'FAILED'],
  READY: ['SCHEDULED', 'PLAYING_FILE', 'PLAYING_LIVE', 'TRANSITIONING', 'EMERGENCY_SLATE', 'STOPPING', 'FAILED'],
  SCHEDULED: ['PLAYING_FILE', 'PLAYING_LIVE', 'TRANSITIONING', 'EMERGENCY_SLATE', 'STOPPING', 'FAILED'],
  PLAYING_FILE: ['TRANSITIONING', 'PLAYING_LIVE', 'EMERGENCY_SLATE', 'RECOVERING', 'DEGRADED', 'STOPPING', 'FAILED'],
  PLAYING_LIVE: ['TRANSITIONING', 'PLAYING_FILE', 'EMERGENCY_SLATE', 'RECOVERING', 'DEGRADED', 'STOPPING', 'FAILED'],
  TRANSITIONING: ['PLAYING_FILE', 'PLAYING_LIVE', 'EMERGENCY_SLATE', 'DEGRADED', 'FAILED'],
  EMERGENCY_SLATE: ['RECOVERING', 'TRANSITIONING', 'PLAYING_FILE', 'PLAYING_LIVE', 'SCHEDULED', 'READY', 'STOPPING', 'FAILED'],
  RECOVERING: ['PLAYING_FILE', 'PLAYING_LIVE', 'TRANSITIONING', 'SCHEDULED', 'READY', 'EMERGENCY_SLATE', 'DEGRADED', 'FAILED'],
  DEGRADED: ['PLAYING_FILE', 'PLAYING_LIVE', 'EMERGENCY_SLATE', 'RECOVERING', 'STOPPING', 'FAILED'],
  FAILED: ['INITIALIZING', 'IDLE'],
  STOPPING: ['IDLE', 'FAILED']
};

export interface ChannelOpsEngineConfig {
  clock?: IClock;
  logger?: OpsEventLogger;
  maxRetries?: number;
  onDiscontinuity?: (transition: TransitionEvent) => void;
}

export class ChannelOpsEngine {
  private state: ChannelOpsState = 'IDLE';
  private clock: IClock;
  private scheduleEngine: ScheduleEngine;
  private mediaQueue: MediaQueue;
  private continuityMonitor: ContinuityMonitor;
  private logger: OpsEventLogger;

  private activeProgramme: ProgrammeScheduleEntry | null = null;
  private activeSourceType: SourceType = 'file';
  private retryCount: number = 0;
  private readonly maxRetries: number;
  private isEmergencySlateActive: boolean = false;
  private lastTransition?: TransitionEvent;
  private lastPlaylistUpdateMs: number = 0;
  private lastSegmentSequence: number = 0;
  private droppedSegments: number = 0;

  private onDiscontinuityCallback?: (transition: TransitionEvent) => void;

  constructor(config: ChannelOpsEngineConfig = {}) {
    this.clock = config.clock ?? new SystemClock();
    this.logger = config.logger ?? new OpsEventLogger();
    this.scheduleEngine = new ScheduleEngine(this.clock);
    this.mediaQueue = new MediaQueue();
    this.continuityMonitor = new ContinuityMonitor();
    this.maxRetries = config.maxRetries ?? 3;
    this.onDiscontinuityCallback = config.onDiscontinuity;
    this.lastPlaylistUpdateMs = this.clock.now();
  }

  public getScheduleEngine(): ScheduleEngine {
    return this.scheduleEngine;
  }

  public getMediaQueue(): MediaQueue {
    return this.mediaQueue;
  }

  public getLogger(): OpsEventLogger {
    return this.logger;
  }

  public getContinuityMonitor(): ContinuityMonitor {
    return this.continuityMonitor;
  }

  public getClock(): IClock {
    return this.clock;
  }

  public setClock(clock: IClock): void {
    this.clock = clock;
    this.scheduleEngine.setClock(clock);
  }

  public getState(): ChannelOpsState {
    return this.state;
  }

  /**
   * Safe state transition with validation against allowed state graph
   */
  public transitionTo(nextState: ChannelOpsState, reason?: string): void {
    if (this.state === nextState) return;

    const allowed = VALID_OPS_TRANSITIONS[this.state];
    if (!allowed || !allowed.includes(nextState)) {
      const errMsg = `Illegal state transition from ${this.state} to ${nextState}`;
      this.logger.log('STATE_TRANSITION_REJECTED', errMsg, 'ERROR');
      throw new Error(errMsg);
    }

    const previousState = this.state;
    this.state = nextState;
    this.logger.log(
      'STATE_CHANGED',
      `Channel 999 transitioned from ${previousState} to ${nextState}${reason ? ` (${reason})` : ''}`,
      nextState === 'FAILED' ? 'CRITICAL' : nextState === 'EMERGENCY_SLATE' ? 'WARNING' : 'INFO'
    );
  }

  /**
   * Initializes operations engine
   */
  public initialize(): void {
    this.transitionTo('INITIALIZING', 'Starting engine initialization');
    this.retryCount = 0;
    this.isEmergencySlateActive = false;
    this.lastPlaylistUpdateMs = this.clock.now();
    this.transitionTo('READY', 'Engine initialized and ready for schedule');
  }

  /**
   * Starts scheduled channel playback
   */
  public startSchedule(): void {
    if (this.state !== 'READY' && this.state !== 'IDLE') {
      throw new Error(`Cannot start schedule from state: ${this.state}`);
    }
    this.transitionTo('SCHEDULED', 'Channel scheduled execution initiated');
    this.evaluateScheduleTick();
  }

  /**
   * Evaluates the current schedule against the clock, triggering transitions as necessary.
   */
  public evaluateScheduleTick(): void {
    const now = this.clock.now();
    const currentProg = this.scheduleEngine.getCurrentProgramme(now);

    // If currently running an emergency slate triggered manually, maintain slate unless scheduled item overrides
    if (this.isEmergencySlateActive && this.state === 'EMERGENCY_SLATE') {
      return;
    }

    if (currentProg) {
      if (!this.activeProgramme || this.activeProgramme.id !== currentProg.id) {
        this.executeProgrammeTransition(currentProg);
      }
    } else {
      // No scheduled programme for current time
      if (this.activeProgramme) {
        // Complete previous programme
        this.activeProgramme.status = 'COMPLETED';
        this.logger.log('PROGRAMME_COMPLETED', `Completed programme '${this.activeProgramme.id}'`, 'INFO', this.activeProgramme.id);
        this.activeProgramme = null;
      }

      // Check media queue
      const nextQueueItem = this.mediaQueue.peek();
      if (nextQueueItem && nextQueueItem.status !== 'PLAYING') {
        this.executeQueueItemTransition(nextQueueItem);
      } else if (!this.activeProgramme && this.state !== 'IDLE' && this.state !== 'STOPPING') {
        // Broadcast gap detected; engage emergency slate
        this.triggerEmergencySlate('Broadcast schedule gap / media underrun');
      }
    }
  }

  /**
   * Executes a programme transition with HLS discontinuity signaling.
   */
  public executeProgrammeTransition(newProgramme: ProgrammeScheduleEntry): void {
    const prevProgramme = this.activeProgramme;
    const transitionType: TransitionType = 
      newProgramme.sourceType === 'live' ? 'file-to-live' :
      prevProgramme?.sourceType === 'live' ? 'live-to-file' : 'file-to-file';

    this.transitionTo('TRANSITIONING', `Transitioning to programme '${newProgramme.id}'`);

    const transitionEvent: TransitionEvent = {
      transitionId: `TR-${Date.now()}`,
      type: transitionType,
      fromProgrammeId: prevProgramme?.id,
      toProgrammeId: newProgramme.id,
      discontinuitySignaled: true,
      timestamp: this.clock.now(),
      status: 'IN_PROGRESS'
    };

    if (this.onDiscontinuityCallback) {
      this.onDiscontinuityCallback(transitionEvent);
    }

    // Update active programme
    if (prevProgramme) {
      prevProgramme.status = 'COMPLETED';
    }
    newProgramme.status = 'PLAYING';
    this.activeProgramme = newProgramme;
    this.activeSourceType = newProgramme.sourceType;
    this.isEmergencySlateActive = false;
    this.retryCount = 0;

    transitionEvent.status = 'COMPLETED';
    this.lastTransition = transitionEvent;

    const targetState: ChannelOpsState = newProgramme.sourceType === 'live' ? 'PLAYING_LIVE' : 'PLAYING_FILE';
    this.transitionTo(targetState, `Now broadcasting '${newProgramme.title}' (${newProgramme.sourceType})`);

    this.logger.log(
      'TRANSITION_COMPLETED',
      `Discontinuity signaled: Switched to '${newProgramme.title}' [${newProgramme.id}]`,
      'INFO',
      newProgramme.id,
      newProgramme.mediaRef
    );
  }

  private executeQueueItemTransition(queueItem: ProgrammeScheduleEntry): void {
    queueItem.status = 'PLAYING';
    this.activeProgramme = queueItem;
    this.activeSourceType = queueItem.sourceType;
    this.isEmergencySlateActive = false;

    const targetState: ChannelOpsState = queueItem.sourceType === 'live' ? 'PLAYING_LIVE' : 'PLAYING_FILE';
    this.transitionTo(targetState, `Playing queued item '${queueItem.title}'`);
  }

  /**
   * Triggers emergency slate failover
   */
  public triggerEmergencySlate(reason: string): void {
    this.isEmergencySlateActive = true;
    this.activeSourceType = 'slate';
    const failedProg = this.activeProgramme;
    if (this.activeProgramme) {
      this.activeProgramme.status = 'FAILED';
      this.activeProgramme = null;
    }

    const transitionEvent: TransitionEvent = {
      transitionId: `TR-SLATE-${Date.now()}`,
      type: 'emergency-slate',
      fromProgrammeId: failedProg?.id,
      toProgrammeId: 'EMERGENCY_SLATE_SOURCE',
      discontinuitySignaled: true,
      timestamp: this.clock.now(),
      status: 'COMPLETED'
    };

    this.lastTransition = transitionEvent;
    if (this.onDiscontinuityCallback) {
      this.onDiscontinuityCallback(transitionEvent);
    }

    this.transitionTo('EMERGENCY_SLATE', `Emergency slate engaged: ${reason}`);
    this.logger.log('EMERGENCY_SLATE_ACTIVATED', reason, 'WARNING', failedProg?.id);
  }

  /**
   * Resumes normal scheduled broadcast from emergency slate
   */
  public resumeSchedule(): void {
    if (!this.isEmergencySlateActive && this.state !== 'EMERGENCY_SLATE') {
      return;
    }

    this.logger.log('SCHEDULE_RESUMPTION', 'Operator requested schedule resumption', 'INFO');
    this.isEmergencySlateActive = false;
    this.retryCount = 0;

    const transitionEvent: TransitionEvent = {
      transitionId: `TR-RESUME-${Date.now()}`,
      type: 'slate-to-schedule',
      fromProgrammeId: 'EMERGENCY_SLATE_SOURCE',
      discontinuitySignaled: true,
      timestamp: this.clock.now(),
      status: 'COMPLETED'
    };

    this.lastTransition = transitionEvent;
    if (this.onDiscontinuityCallback) {
      this.onDiscontinuityCallback(transitionEvent);
    }

    this.transitionTo('RECOVERING', 'Resuming from emergency slate');
    this.evaluateScheduleTick();

    // If still in recovering, transition to SCHEDULED or READY
    if (this.state === 'RECOVERING') {
      this.transitionTo('SCHEDULED', 'Schedule resumed');
    }
  }

  /**
   * Bounded failure recovery handler:
   * Increments retry counter; triggers EMERGENCY_SLATE if max retries exceeded.
   */
  public handlePlaybackFailure(errorMsg: string): void {
    this.retryCount++;
    this.logger.log(
      'PLAYBACK_FAILURE',
      `Playback failure (attempt ${this.retryCount}/${this.maxRetries}): ${errorMsg}`,
      'ERROR',
      this.activeProgramme?.id
    );

    if (this.retryCount >= this.maxRetries) {
      this.logger.log(
        'MAX_RETRIES_EXCEEDED',
        `Max retries (${this.maxRetries}) exceeded. Cutting over to emergency slate.`,
        'CRITICAL',
        this.activeProgramme?.id
      );
      this.triggerEmergencySlate(`Exceeded max retries (${this.maxRetries}) on playback failure`);
    } else {
      this.transitionTo('RECOVERING', `Attempting playback recovery (${this.retryCount}/${this.maxRetries})`);
    }
  }

  /**
   * Operator Skip: Skips currently playing programme and advances to next
   */
  public skipCurrentProgramme(): boolean {
    if (!this.activeProgramme) {
      return false;
    }

    const skippedId = this.activeProgramme.id;
    this.activeProgramme.status = 'SKIPPED';
    this.logger.log('OPERATOR_SKIP', `Operator skipped programme '${skippedId}'`, 'WARNING', skippedId);

    // If item was in media queue, dequeue it
    const queuePeek = this.mediaQueue.peek();
    if (queuePeek && queuePeek.id === skippedId) {
      // Temporarily mark as skipped to allow dequeue
      queuePeek.status = 'SKIPPED';
      this.mediaQueue.dequeue();
    }

    this.activeProgramme = null;
    this.evaluateScheduleTick();
    return true;
  }

  /**
   * Record segment progression from HLS engine
   */
  public recordSegmentProduced(sequence: number): void {
    this.lastSegmentSequence = sequence;
    this.lastPlaylistUpdateMs = this.clock.now();
  }

  /**
   * Record dropped segment
   */
  public recordDroppedSegment(): void {
    this.droppedSegments++;
  }

  /**
   * Comprehensive operational status
   */
  public getStatus(): OpsEngineStatus {
    const now = this.clock.now();
    const nextProg = this.scheduleEngine.getNextProgramme(now);

    const continuity = this.continuityMonitor.evaluate({
      activeWorker: true,
      activeFfmpeg: this.state === 'PLAYING_FILE' || this.state === 'PLAYING_LIVE',
      lastPlaylistUpdateMs: this.lastPlaylistUpdateMs,
      lastSegmentSequence: this.lastSegmentSequence,
      droppedSegments: this.droppedSegments,
      queueDepth: this.mediaQueue.count,
      nextProgrammeStartTimeMs: nextProg ? nextProg.scheduledStartTime : null,
      nowMs: now,
      isEmergencySlateActive: this.isEmergencySlateActive
    });

    return {
      state: this.state,
      activeProgramme: this.activeProgramme,
      nextProgramme: nextProg,
      activeSourceType: this.activeSourceType,
      continuity,
      retryCount: this.retryCount,
      isEmergencySlateActive: this.isEmergencySlateActive,
      lastTransition: this.lastTransition,
      virtualTimeMs: now
    };
  }

  public stop(): void {
    if (this.state !== 'IDLE') {
      this.transitionTo('STOPPING', 'Stopping channel operations');
      this.activeProgramme = null;
      this.isEmergencySlateActive = false;
      this.transitionTo('IDLE', 'Operations engine idle');
    }
  }
}
