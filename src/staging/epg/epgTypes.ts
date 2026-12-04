/**
 * APEX DIGITAL TV — Phase 3.3.20: Electronic Programme Guide (EPG) & Channel Management Types
 * Target: Channel 999 — Apex Staging Pilot HD
 * Production Channel 101 remains strictly isolated and read-only.
 */

import { ProgrammeQueueStatus, SourceType } from '../ops/opsTypes.js';

export type EpgViewMode = 'daily' | 'weekly' | 'timeline' | 'list';

export interface StagingEpgProgramme {
  id: string;
  channelId: string; // Supports multi-channel: 'channel-999', 'channel-998', etc.
  title: string;
  shortDescription: string;
  fullDescription: string;
  category: string;
  posterUrl?: string;
  scheduledStartTime: number; // UTC Unix Epoch ms
  scheduledEndTime: number;   // UTC Unix Epoch ms
  durationSec: number;
  mediaRef: string;
  sourceType: SourceType;
  status: ProgrammeQueueStatus;
  hostOrPresenter?: string;
  isLive?: boolean;
  createdAt: number;
  updatedAt: number;
}

export type ConflictType =
  | 'OVERLAP'
  | 'DUPLICATE'
  | 'INVALID_TIME'
  | 'INVALID_DURATION'
  | 'MISSING_MEDIA'
  | 'MISSING_METADATA';

export interface ScheduleConflict {
  type: ConflictType;
  message: string;
  programmeId: string;
  conflictingId?: string;
}

export interface ConflictDetectionResult {
  hasConflicts: boolean;
  conflicts: ScheduleConflict[];
  overlapCount: number;
  gapCount: number;
}

export interface MediaLibraryItem {
  id: string;
  filename: string;
  relativePath: string;
  title: string;
  mediaType: string;
  durationSec: number | null;
  resolution: string | null;
  codec: string | null;
  fileSizeBytes: number;
  isAvailable: boolean;
  thumbnailUrl: string | null;
  validationStatus: 'VALID' | 'MISSING' | 'UNSUPPORTED' | 'INVALID_PATH';
}

export interface StagingChannelConfig {
  channelNumber: number; // 999
  channelId: string;     // 'channel-999'
  name: string;          // 'Apex Staging Pilot HD'
  description: string;
  status: 'ONLINE' | 'STANDBY' | 'DEGRADED' | 'MAINTENANCE';
  streamingFormat: string; // 'HLS ABR (360p-1080p)'
  playbackEndpoint: string;
  configuredTimezone: string; // e.g. 'UTC' or 'America/New_York'
  supportedTimezones: string[];
  isProduction: boolean; // false for Channel 999
  isEditable: boolean;   // true for Channel 999, false for Channel 101
}

export interface ProductionChannelReadOnlyInfo {
  channelNumber: number; // 101
  channelId: string;     // 'channel-101'
  name: string;          // 'Apex News & Tech HD'
  description: string;
  status: 'PROTECTED_PRODUCTION';
  port: number;          // 3000
  isProduction: true;
  isEditable: false;
  protectionNote: string;
}
