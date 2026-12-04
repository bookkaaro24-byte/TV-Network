/**
 * APEX DIGITAL TV — Phase 3.3.19: Staging Channel Operations Types
 * Channel 999: Staging Channel Operations, Automated Scheduling & Continuity
 * 
 * Production Channel 101 is strictly isolated.
 */

export type ChannelOpsState =
  | 'IDLE'
  | 'INITIALIZING'
  | 'READY'
  | 'SCHEDULED'
  | 'PLAYING_FILE'
  | 'PLAYING_LIVE'
  | 'TRANSITIONING'
  | 'EMERGENCY_SLATE'
  | 'RECOVERING'
  | 'DEGRADED'
  | 'FAILED'
  | 'STOPPING';

export type ProgrammeQueueStatus =
  | 'PENDING'
  | 'VALIDATING'
  | 'READY'
  | 'PLAYING'
  | 'COMPLETED'
  | 'SKIPPED'
  | 'FAILED'
  | 'CANCELLED';

export type ContinuityHealth =
  | 'HEALTHY'
  | 'WARNING'
  | 'DEGRADED'
  | 'CRITICAL'
  | 'UNKNOWN';

export type SourceType = 'file' | 'live' | 'slate';

export interface ProgrammeScheduleEntry {
  id: string;
  title: string;
  description: string;
  mediaRef: string;
  sourceType: SourceType;
  scheduledStartTime: number; // Unix epoch ms
  scheduledEndTime: number;   // Unix epoch ms
  durationSec: number;
  priority: number;
  status: ProgrammeQueueStatus;
  metadata?: Record<string, unknown>;
}

export type TransitionType =
  | 'file-to-file'
  | 'file-to-live'
  | 'live-to-file'
  | 'emergency-slate'
  | 'slate-to-schedule';

export interface TransitionEvent {
  transitionId: string;
  type: TransitionType;
  fromProgrammeId?: string;
  toProgrammeId?: string;
  discontinuitySignaled: boolean;
  timestamp: number;
  status: 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'FAILED';
}

export type EventSeverity = 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';

export interface OpsEventRecord {
  eventId: string;
  timestamp: number;
  channelId: string; // 'channel-999'
  type: string;
  severity: EventSeverity;
  programmeId?: string;
  sourceId?: string;
  message: string;
  details?: Record<string, unknown>;
}

export interface ContinuityMetrics {
  health: ContinuityHealth;
  activeWorker: boolean;
  activeFfmpeg: boolean;
  playlistAgeMs: number;
  lastSegmentSequence: number;
  droppedSegments: number;
  queueDepth: number;
  timeUntilNextProgrammeMs: number;
  notes: string[];
}

export interface OpsEngineStatus {
  state: ChannelOpsState;
  activeProgramme: ProgrammeScheduleEntry | null;
  nextProgramme: ProgrammeScheduleEntry | null;
  activeSourceType: SourceType;
  continuity: ContinuityMetrics;
  retryCount: number;
  isEmergencySlateActive: boolean;
  lastTransition?: TransitionEvent;
  virtualTimeMs: number;
}
