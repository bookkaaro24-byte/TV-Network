/**
 * APEX DIGITAL TV - PHASE 3.3.8
 * Channel 999 Staging Pilot Types & Contracts
 */

export interface SegmentMetadata {
  sequenceNumber: number;          // HLS media sequence identifier
  filename: string;                // e.g., segment_1001.ts
  durationSec: number;             // e.g., 2.000000
  ptsStart: number;                // 90 kHz MPEG-TS PTS start
  ptsEnd: number;                  // 90 kHz MPEG-TS PTS end
  audioPackets: number;            // AAC packet count in this segment (94 or 93)
  audioSamples: number;            // PCM samples packed (96,256 or 95,232)
  isDiscontinuity: boolean;        // True if this segment follows a profile/stream change
  createdAt: number;               // UNIX timestamp ms
  fileSizeBytes: number;           // Actual disk size in bytes
  sourceType: 'primary' | 'slate' | 'live';
}

export interface StagingFiveVariableState {
  // 1. Persistent allocated-ID highwater (DB transaction counter simulation)
  allocatedIdentifierHighwater: number;

  // 2. RFC 8216 HLS media sequence (Monotonically increments by +1 on window slide)
  hlsMediaSequence: number;

  // 3. Last successfully published segment metadata
  lastPublishedSegment: SegmentMetadata | null;

  // 4. RFC 8216 Discontinuity sequence (Increments ONLY when a discontinuity tag drops off top)
  discontinuitySequence: number;

  // 5. Continuous 90 kHz master clock epoch (Decoupled from media sequence)
  mediaTimestampEpoch: number;
}

export interface StagingHealthStatus {
  status: 'healthy' | 'degraded' | 'initializing' | 'stopped';
  channelId: string;
  channelNumber: number;
  bindHost: string;
  port: number;
  uptimeSeconds: number;
  activeFeed: 'primary' | 'slate' | 'live';
  totalSegmentsEmitted: number;
  windowSegmentCount: number;
  diskRetainedSegmentCount: number;
  lastPublishedSequence: number;
  discontinuitySequence: number;
  aacCadencePosition: number;
  processMetrics: {
    pid: number;
    heapUsedMb: number;
    rssMb: number;
  };
  isolationVerified: boolean;
}

export interface TsduckValidationResult {
  hasVideoPid: boolean;
  hasAudioPid: boolean;
  hasPmtPid: boolean;
  pcrPidMatchesVideo: boolean;
  pcrMaxIntervalMs: number;
  patMaxIntervalSec: number;
  videoCodec: string;
  audioCodec: string;
  hasKeyframeAtStart: boolean;
  ptsDtsContinuous: boolean;
}
