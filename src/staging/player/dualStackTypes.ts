/**
 * APEX DIGITAL TV - PHASE 3.3.17
 * Intelligent Dual-Stack Playback Engine Types & Contracts
 * Target: Channel 999 Staging Subsystem
 */

export type PlaybackState =
  | 'IDLE'
  | 'INITIALIZING'
  | 'HLS_NATIVE'
  | 'HLS_JS'
  | 'MP4_FALLBACK'
  | 'BUFFERING'
  | 'PLAYING'
  | 'PAUSED'
  | 'RECOVERING'
  | 'DEGRADED'
  | 'FAILED';

export type PlaybackMode = 'NATIVE_HLS' | 'HLS_JS' | 'MP4_FALLBACK';

export type ErrorSeverity = 'WARN' | 'RECOVERABLE' | 'FATAL';

export interface DiagnosticEvent {
  timestamp: number;
  type: string;
  severity: ErrorSeverity;
  message: string;
  metadata?: Record<string, any>;
}

export interface QualityLevel {
  id: number;
  width: number;
  height: number;
  bitrateBps: number;
  label: string;
}

export interface PlayerMetrics {
  timeToFirstFrameMs: number | null;
  totalBufferingDurationMs: number;
  bufferingEventsCount: number;
  fatalErrorsCount: number;
  recoveredErrorsCount: number;
  currentBitrateKbps: number;
  currentResolution: string;
  currentMode: PlaybackMode;
  recoveryAttempts: number;
  lastError: string | null;
  lastStateChangeTimestamp: number;
  selectedQualityLevel: number; // -1 for Auto, or 0..N
  isAutoQuality: boolean;
}

export interface DualStackConfig {
  channelId: string;
  hlsUrl: string;
  fallbackMp4Url: string;
  maxRecoveryAttempts: number;
  recoveryTimeoutMs: number;
  bufferStallThresholdMs: number;
  preferNativeHlsOnMobile: boolean;
  enableDiagnosticLogging: boolean;
}

export interface BrowserCapabilities {
  supportsNativeHls: boolean;
  supportsHlsJs: boolean;
  isMobileDevice: boolean;
  isSafari: boolean;
  isIOS: boolean;
  userAgent: string;
}
