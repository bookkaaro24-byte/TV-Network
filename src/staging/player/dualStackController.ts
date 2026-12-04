/**
 * APEX DIGITAL TV - PHASE 3.3.17
 * Intelligent Dual-Stack Playback State Machine & Controller
 * Target: Channel 999 Staging Subsystem
 */

import Hls from 'hls.js';
import {
  PlaybackState,
  PlaybackMode,
  PlayerMetrics,
  DualStackConfig,
  BrowserCapabilities,
  DiagnosticEvent,
  ErrorSeverity,
  QualityLevel,
} from './dualStackTypes';

export const DEFAULT_DUAL_STACK_CONFIG: DualStackConfig = {
  channelId: 'apex-999',
  hlsUrl: '/iptv/channel/channel-999.m3u8',
  fallbackMp4Url: '/master_broadcast_feed.mp4',
  maxRecoveryAttempts: 3,
  recoveryTimeoutMs: 5000,
  bufferStallThresholdMs: 3000,
  preferNativeHlsOnMobile: true,
  enableDiagnosticLogging: true,
};

export class DualStackPlaybackController {
  private state: PlaybackState = 'IDLE';
  private mode: PlaybackMode = 'HLS_JS';
  private config: DualStackConfig;
  private videoElement: HTMLVideoElement | null = null;
  private hlsInstance: Hls | null = null;
  private capabilities: BrowserCapabilities;
  
  private metrics: PlayerMetrics = {
    timeToFirstFrameMs: null,
    totalBufferingDurationMs: 0,
    bufferingEventsCount: 0,
    fatalErrorsCount: 0,
    recoveredErrorsCount: 0,
    currentBitrateKbps: 0,
    currentResolution: '1080p60',
    currentMode: 'HLS_JS',
    recoveryAttempts: 0,
    lastError: null,
    lastStateChangeTimestamp: Date.now(),
    selectedQualityLevel: -1,
    isAutoQuality: true,
  };

  private levels: QualityLevel[] = [];

  private initTimestamp: number = 0;
  private bufferStartTimestamp: number | null = null;
  private recoveryTimer: any = null;
  private listeners: Array<{ type: string; listener: (...args: any[]) => void }> = [];
  private stateChangeCallbacks: Array<(state: PlaybackState, metrics: PlayerMetrics) => void> = [];
  private diagnosticEvents: DiagnosticEvent[] = [];

  constructor(
    config: Partial<DualStackConfig> = {},
    customCapabilities?: Partial<BrowserCapabilities>
  ) {
    this.config = { ...DEFAULT_DUAL_STACK_CONFIG, ...config };
    this.capabilities = this.detectCapabilities(customCapabilities);
    this.mode = this.resolveInitialMode();
    this.metrics.currentMode = this.mode;
  }

  /**
   * Detects client browser playback capabilities
   */
  public detectCapabilities(override?: Partial<BrowserCapabilities>): BrowserCapabilities {
    if (override) {
      return {
        supportsNativeHls: override.supportsNativeHls ?? false,
        supportsHlsJs: override.supportsHlsJs ?? false,
        isMobileDevice: override.isMobileDevice ?? false,
        isSafari: override.isSafari ?? false,
        isIOS: override.isIOS ?? false,
        userAgent: override.userAgent || 'custom-agent',
      };
    }

    if (typeof window === 'undefined') {
      return {
        supportsNativeHls: false,
        supportsHlsJs: false,
        isMobileDevice: false,
        isSafari: false,
        isIOS: false,
        userAgent: 'server-environment',
      };
    }

    const ua = navigator.userAgent;
    const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isSafari = /^((?!chrome|android).)*safari/i.test(ua);
    const isMobileDevice = /Mobi|Android|iPhone|iPad/i.test(ua) || isIOS;

    const dummyVideo = document.createElement('video');
    const supportsNativeHls = Boolean(
      dummyVideo.canPlayType &&
      (dummyVideo.canPlayType('application/vnd.apple.mpegurl') ||
       dummyVideo.canPlayType('application/x-mpegURL'))
    );
    const supportsHlsJs = Boolean(Hls && Hls.isSupported());

    return {
      supportsNativeHls,
      supportsHlsJs,
      isMobileDevice,
      isSafari,
      isIOS,
      userAgent: ua,
    };
  }

  /**
   * Resolves the initial playback mode deterministically
   */
  public resolveInitialMode(): PlaybackMode {
    if (this.config.preferNativeHlsOnMobile && (this.capabilities.isIOS || this.capabilities.isSafari) && this.capabilities.supportsNativeHls) {
      return 'NATIVE_HLS';
    }
    if (this.capabilities.supportsHlsJs) {
      return 'HLS_JS';
    }
    if (this.capabilities.supportsNativeHls) {
      return 'NATIVE_HLS';
    }
    return 'MP4_FALLBACK';
  }

  /**
   * Transition state machine safely with deterministic validation
   */
  public transitionTo(newState: PlaybackState, reason?: string): void {
    const previousState = this.state;
    if (previousState === newState) return;

    // Transition validation rules:
    // When in MP4_FALLBACK, do not revert to HLS_JS or HLS_NATIVE automatically unless explicit INITIALIZING
    if (previousState === 'MP4_FALLBACK' && (newState === 'HLS_JS' || newState === 'HLS_NATIVE')) {
      this.logDiagnostic('WARN', `Prevented flap from MP4_FALLBACK directly to ${newState} without INITIALIZING.`);
      return;
    }

    this.state = newState;
    this.metrics.lastStateChangeTimestamp = Date.now();

    this.logDiagnostic('WARN', `State Transition: ${previousState} -> ${newState}${reason ? ` (${reason})` : ''}`);

    // Notify listeners
    for (const cb of this.stateChangeCallbacks) {
      try {
        cb(this.state, { ...this.metrics });
      } catch (err) {
        console.error('[DualStackController] Callback error:', err);
      }
    }
  }

  /**
   * Mounts video element and binds listeners
   */
  public attachMedia(video: HTMLVideoElement): void {
    this.teardown();
    this.videoElement = video;
    this.initTimestamp = Date.now();
    this.transitionTo('INITIALIZING', 'Media attached');

    this.bindVideoEvents(video);

    if (this.mode === 'HLS_JS') {
      this.initHlsJs(video);
    } else if (this.mode === 'NATIVE_HLS') {
      this.initNativeHls(video);
    } else {
      this.initMp4Fallback(video, 'Initial mode is MP4_FALLBACK');
    }
  }

  private initHlsJs(video: HTMLVideoElement): void {
    this.transitionTo('HLS_JS', 'Initializing Hls.js pipeline');
    if (!Hls.isSupported()) {
      this.initMp4Fallback(video, 'HLS.js not supported in current runtime');
      return;
    }

    const hls = new Hls({
      enableWorker: true,
      lowLatencyMode: true,
      backBufferLength: 60,
      maxBufferLength: 30,
      liveSyncDurationCount: 3,
      manifestLoadingTimeOut: 4000,
      manifestLoadingMaxRetry: 2,
      levelLoadingTimeOut: 4000,
      levelLoadingMaxRetry: 2,
    });

    this.hlsInstance = hls;
    hls.attachMedia(video);

    hls.on(Hls.Events.MEDIA_ATTACHED, () => {
      hls.loadSource(this.config.hlsUrl);
    });

    hls.on(Hls.Events.MANIFEST_PARSED, (_event, data) => {
      this.levels = (data.levels || []).map((lvl: any, index: number) => ({
        id: index,
        width: lvl.width || 0,
        height: lvl.height || 0,
        bitrateBps: lvl.bitrate || 0,
        label: lvl.height ? `${lvl.height}p` : `${Math.round((lvl.bitrate || 0) / 1000)}k`,
      }));
      this.logDiagnostic('WARN', `HLS Manifest parsed with ${data.levels.length} quality levels`);
      video.play().catch(err => {
        this.logDiagnostic('WARN', `Autoplay prevented: ${err.message}. Muting to resume.`);
        video.muted = true;
        video.play().catch(() => {});
      });
    });

    hls.on(Hls.Events.LEVEL_SWITCHED, (_event, data) => {
      const level = hls.levels[data.level];
      if (level && level.bitrate) {
        this.metrics.currentBitrateKbps = Math.round(level.bitrate / 1000);
        this.metrics.currentResolution = `${level.width || 1920}x${level.height || 1080}`;
        this.logDiagnostic('WARN', `ABR: Switched to level ${data.level} (${this.metrics.currentResolution} @ ${this.metrics.currentBitrateKbps} kbps)`);
      }
    });

    hls.on(Hls.Events.ERROR, (_event, data) => {
      this.handleHlsError(data);
    });
  }

  private initNativeHls(video: HTMLVideoElement): void {
    this.transitionTo('HLS_NATIVE', 'Initializing native HLS stream');
    video.src = this.config.hlsUrl;
    video.load();
    video.play().catch(err => {
      this.logDiagnostic('WARN', `Native autoplay prevented: ${err.message}. Muting.`);
      video.muted = true;
      video.play().catch(() => {});
    });
  }

  public initMp4Fallback(video: HTMLVideoElement, reason: string): void {
    this.mode = 'MP4_FALLBACK';
    this.metrics.currentMode = 'MP4_FALLBACK';
    this.metrics.fatalErrorsCount++;
    this.metrics.lastError = reason;

    if (this.hlsInstance) {
      try {
        this.hlsInstance.destroy();
      } catch {}
      this.hlsInstance = null;
    }

    this.transitionTo('MP4_FALLBACK', reason);
    video.src = this.config.fallbackMp4Url;
    video.load();
    video.play().catch(err => {
      video.muted = true;
      video.play().catch(() => {});
    });
  }

  /**
   * Resets and triggers reconnect to live HLS
   */
  public reconnectToLiveHls(video?: HTMLVideoElement): void {
    this.logDiagnostic('WARN', 'Operator initiated manual reconnect to Live HLS stream.');
    this.metrics.recoveryAttempts = 0;
    this.mode = this.resolveInitialMode();
    this.metrics.currentMode = this.mode;
    this.transitionTo('INITIALIZING', 'Manual operator reset');
    const target = video || this.videoElement;
    if (target) {
      this.attachMedia(target);
    }
  }

  private handleHlsError(data: { fatal: boolean; type: string; details: string }): void {
    if (!data.fatal) {
      this.logDiagnostic('WARN', `Non-fatal HLS event: ${data.details}`);
      return;
    }

    this.metrics.recoveryAttempts++;
    this.logDiagnostic('RECOVERABLE', `Fatal HLS error (${data.type}: ${data.details}). Attempt ${this.metrics.recoveryAttempts}/${this.config.maxRecoveryAttempts}`);

    if (this.metrics.recoveryAttempts > this.config.maxRecoveryAttempts) {
      this.logDiagnostic('FATAL', 'Recovery threshold exceeded. Engaging MP4 fallback.');
      if (this.videoElement) {
        this.initMp4Fallback(this.videoElement, `Exceeded max recovery attempts (${data.details})`);
      } else {
        this.transitionTo('FAILED', 'Exceeded max recovery attempts');
      }
      return;
    }

    this.transitionTo('RECOVERING', `Attempting recovery for ${data.details}`);

    if (data.type === Hls.ErrorTypes.NETWORK_ERROR) {
      if (this.hlsInstance) {
        this.hlsInstance.startLoad();
        this.metrics.recoveredErrorsCount++;
      }
    } else if (data.type === Hls.ErrorTypes.MEDIA_ERROR) {
      if (this.hlsInstance) {
        this.hlsInstance.recoverMediaError();
        this.metrics.recoveredErrorsCount++;
      }
    } else {
      if (this.videoElement) {
        this.initMp4Fallback(this.videoElement, `Unrecoverable fatal error: ${data.details}`);
      }
    }
  }

  private bindVideoEvents(video: HTMLVideoElement): void {
    const onPlaying = () => {
      if (this.metrics.timeToFirstFrameMs === null && this.initTimestamp > 0) {
        this.metrics.timeToFirstFrameMs = Date.now() - this.initTimestamp;
      }
      if (this.bufferStartTimestamp) {
        const stallDuration = Date.now() - this.bufferStartTimestamp;
        this.metrics.totalBufferingDurationMs += stallDuration;
        this.bufferStartTimestamp = null;
      }
      this.transitionTo('PLAYING', 'Media playing');
    };

    const onPause = () => {
      if (this.state !== 'RECOVERING' && this.state !== 'MP4_FALLBACK') {
        this.transitionTo('PAUSED', 'Media paused');
      }
    };

    const onWaiting = () => {
      this.metrics.bufferingEventsCount++;
      this.bufferStartTimestamp = Date.now();
      this.transitionTo('BUFFERING', 'Buffer underrun');
    };

    const onError = () => {
      const err = video.error;
      const errMsg = err ? `HTMLMediaElement error code: ${err.code}` : 'Unknown video element error';
      this.logDiagnostic('FATAL', errMsg);
      if (this.state !== 'MP4_FALLBACK') {
        this.initMp4Fallback(video, errMsg);
      } else {
        this.transitionTo('FAILED', errMsg);
      }
    };

    video.addEventListener('playing', onPlaying);
    video.addEventListener('pause', onPause);
    video.addEventListener('waiting', onWaiting);
    video.addEventListener('error', onError);

    this.listeners = [
      { type: 'playing', listener: onPlaying },
      { type: 'pause', listener: onPause },
      { type: 'waiting', listener: onWaiting },
      { type: 'error', listener: onError },
    ];
  }

  /**
   * Logs a diagnostic event with automatic PII / Secret scrubbing
   */
  public logDiagnostic(severity: ErrorSeverity, message: string, metadata?: Record<string, any>): void {
    if (!this.config.enableDiagnosticLogging) return;

    // Scrub secrets / auth / query params
    const sanitizedMsg = message
      .replace(/key=[^&\s]+/gi, 'key=***')
      .replace(/token=[^&\s]+/gi, 'token=***')
      .replace(/Bearer\s+[^&\s]+/gi, 'Bearer ***')
      .replace(/password=[^&\s]+/gi, 'password=***');

    const sanitizedMeta = metadata ? JSON.parse(JSON.stringify(metadata, (key, value) => {
      if (/token|key|secret|auth|password/i.test(key)) return '***';
      return value;
    })) : undefined;

    const event: DiagnosticEvent = {
      timestamp: Date.now(),
      type: 'PLAYER_DIAGNOSTIC',
      severity,
      message: sanitizedMsg,
      metadata: sanitizedMeta,
    };

    this.diagnosticEvents.push(event);
    if (this.diagnosticEvents.length > 100) {
      this.diagnosticEvents.shift();
    }
  }

  public subscribeStateChange(cb: (state: PlaybackState, metrics: PlayerMetrics) => void): () => void {
    this.stateChangeCallbacks.push(cb);
    return () => {
      this.stateChangeCallbacks = this.stateChangeCallbacks.filter(c => c !== cb);
    };
  }

  public getState(): PlaybackState {
    return this.state;
  }

  public getMode(): PlaybackMode {
    return this.mode;
  }

  public getMetrics(): PlayerMetrics {
    return { ...this.metrics };
  }

  public getDiagnosticEvents(): DiagnosticEvent[] {
    return [...this.diagnosticEvents];
  }

  public getCapabilities(): BrowserCapabilities {
    return { ...this.capabilities };
  }

  public getLevels(): QualityLevel[] {
    return [...this.levels];
  }

  public getCurrentLevel(): number {
    return this.metrics.selectedQualityLevel;
  }

  public isAutoQuality(): boolean {
    return this.metrics.isAutoQuality;
  }

  public setQualityLevel(levelIndex: number): void {
    if (levelIndex < -1 || (this.levels.length > 0 && levelIndex >= this.levels.length)) {
      this.logDiagnostic('WARN', `Invalid quality level index requested: ${levelIndex}`);
      return;
    }

    if (levelIndex === -1) {
      this.metrics.isAutoQuality = true;
      this.metrics.selectedQualityLevel = -1;
      if (this.hlsInstance) {
        this.hlsInstance.currentLevel = -1;
      }
      this.logDiagnostic('WARN', 'Adaptive Bitrate Streaming (ABR): Auto quality mode engaged');
    } else {
      this.metrics.isAutoQuality = false;
      this.metrics.selectedQualityLevel = levelIndex;
      if (this.hlsInstance) {
        this.hlsInstance.currentLevel = levelIndex;
      }
      const lvl = this.levels[levelIndex];
      if (lvl) {
        this.metrics.currentBitrateKbps = Math.round(lvl.bitrateBps / 1000);
        this.metrics.currentResolution = `${lvl.width}x${lvl.height}`;
      }
      this.logDiagnostic('WARN', `Manual quality level locked to index ${levelIndex} (${lvl?.label || 'Custom'})`);
    }

    for (const cb of this.stateChangeCallbacks) {
      try { cb(this.state, { ...this.metrics }); } catch {}
    }
  }

  public setMockLevels(mockLevels: QualityLevel[]): void {
    this.levels = [...mockLevels];
  }

  /**
   * Clean destruction of all active processes and bindings
   */
  public teardown(): void {
    if (this.recoveryTimer) {
      clearTimeout(this.recoveryTimer);
      this.recoveryTimer = null;
    }

    if (this.videoElement) {
      for (const item of this.listeners) {
        this.videoElement.removeEventListener(item.type, item.listener);
      }
      this.listeners = [];
      this.videoElement = null;
    }

    if (this.hlsInstance) {
      try {
        this.hlsInstance.destroy();
      } catch {}
      this.hlsInstance = null;
    }

    this.transitionTo('IDLE', 'Teardown complete');
  }
}
