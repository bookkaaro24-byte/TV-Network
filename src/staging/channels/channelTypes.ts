/**
 * APEX DIGITAL TV — Phase 3.3.21: Multi-Channel Broadcast Network & Channel Templates Types
 * Defines data structures for multi-channel management, channel templates, isolation, and centralized network ops.
 * Target: Staging Subsystem (127.0.0.1:8089)
 * Protected Production Channel 101 remains strictly isolated and read-only.
 */

export type ChannelCategory =
  | 'news'
  | 'entertainment'
  | 'movies'
  | 'sports'
  | 'music'
  | 'documentary'
  | 'educational'
  | 'kids'
  | 'regional'
  | 'general';

export type ChannelOperationalStatus =
  | 'ONLINE'
  | 'STANDBY'
  | 'EMERGENCY_SLATE'
  | 'MAINTENANCE'
  | 'DEACTIVATED';

export type ChannelResolution = '1080p' | '720p' | '480p' | '360p';

export interface StagingChannel {
  id: string;                  // e.g. 'channel-999', 'channel-998'
  channelNumber: number;       // e.g. 999, 998
  name: string;                // e.g. 'Apex Staging Pilot HD'
  callSign: string;            // e.g. 'APEX-PILOT'
  description: string;
  category: ChannelCategory;
  status: ChannelOperationalStatus;
  targetResolution: ChannelResolution;
  isProtectedProduction: boolean; // true ONLY for Channel 101
  templateId?: string;
  logoUrl?: string;
  timezone: string;
  storageDir: string;          // e.g. '/tmp/apex_staging_pilot/channels/channel-999'
  hlsEndpoint: string;         // e.g. '/hls/channels/channel-999/master.m3u8'
  activeWorkerPid?: number | null;
  currentShowTitle?: string;
  nextShowTitle?: string;
  createdAt: number;           // Unix Epoch ms
  updatedAt: number;           // Unix Epoch ms
  deactivatedAt?: number | null;
}

export interface ChannelTemplate {
  id: string;
  name: string;
  category: ChannelCategory;
  description: string;
  defaultResolution: ChannelResolution;
  suggestedCallSign: string;
  defaultTimezone: string;
  programmingFormat: string;
  defaultProgrammes: Array<{
    title: string;
    shortDescription: string;
    category: string;
    durationSec: number;
    sourceType: 'FILE' | 'LIVE_STREAM' | 'EMERGENCY_SLATE';
    hostOrPresenter?: string;
  }>;
  defaultOpsConfig: {
    autoRecover: boolean;
    maxRetries: number;
    emergencySlateEnabled: boolean;
  };
}

export interface NetworkOverviewMetrics {
  totalChannels: number;
  activeChannels: number;
  standbyChannels: number;
  emergencyChannels: number;
  deactivatedChannels: number;
  maxConcurrentWorkers: number;
  activeWorkers: number;
  serverUptime: number;
  lastRefreshed: number;
}

export interface CreateChannelInput {
  channelNumber: number;
  name: string;
  callSign: string;
  description?: string;
  category: ChannelCategory;
  targetResolution?: ChannelResolution;
  templateId?: string;
  timezone?: string;
}

export interface UpdateChannelInput {
  name?: string;
  callSign?: string;
  description?: string;
  category?: ChannelCategory;
  targetResolution?: ChannelResolution;
  timezone?: string;
}

export interface ChannelOperationCommand {
  commandId: string;
  channelId: string;
  action: 'start' | 'stop' | 'slate' | 'resume' | 'skip';
  status: 'REQUESTED' | 'ACCEPTED' | 'RUNNING' | 'COMPLETED' | 'FAILED' | 'UNAVAILABLE';
  reason?: string;
  initiatedAt: number;
  completedAt?: number;
  error?: string;
}

export interface ChannelAuditEvent {
  id: string;
  channelId: string;
  channelNumber: number;
  category: 'NETWORK' | 'CHANNEL' | 'SCHEDULING' | 'PLAYOUT' | 'EMERGENCY' | 'SECURITY';
  severity: 'INFO' | 'WARNING' | 'ERROR' | 'CRITICAL';
  action: string;
  message: string;
  timestamp: number;
  metadata?: Record<string, any>;
}
