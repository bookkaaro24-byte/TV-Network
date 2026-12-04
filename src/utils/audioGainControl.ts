/**
 * Broadcast Audio Gain Control & Automatic Loudness Normalization Utility
 *
 * Uses Web Audio API (DynamicsCompressor -> Adaptive GainNode -> Brickwall Peak Limiter -> AnalyserNode)
 * to measure real-time RMS loudness and automatically level volume across channels, ads, and streams,
 * preventing sudden loudness jumps when switching feeds.
 *
 * Safely falls back to element-level gain ramping for cross-origin or iframe-hosted streams (e.g. YouTube)
 * without ever triggering Web Audio CORS audio muting.
 */

export type AudioNormPreset = 'off' | 'broadcast' | 'night' | 'boost';

export interface AudioGainMetrics {
  enabled: boolean;
  preset: AudioNormPreset;
  dspActive: boolean;
  inputDb: number; // Estimated RMS level in dBFS (-60 to 0)
  currentGain: number; // Applied multiplier (0.25 to 2.40)
  gainDb: number; // Gain in dB
  compressionReductionDb: number; // Active compressor attenuation in dB
  targetDb: number;
  channelCalibratedCount: number;
}

const PRESET_TARGET_DB: Record<AudioNormPreset, number> = {
  off: -18,
  broadcast: -18,
  night: -23,
  boost: -14,
};

const STORAGE_KEY_PRESET = 'bookkaaro_audio_norm_preset_v1';
const STORAGE_KEY_CHANNEL_GAINS = 'bookkaaro_channel_gain_cache_v1';

export function loadSavedAudioNormPreset(): AudioNormPreset {
  if (typeof window === 'undefined') return 'broadcast';
  try {
    const raw = localStorage.getItem(STORAGE_KEY_PRESET);
    if (raw === 'off' || raw === 'broadcast' || raw === 'night' || raw === 'boost') {
      return raw;
    }
  } catch {}
  return 'broadcast';
}

export function saveAudioNormPreset(preset: AudioNormPreset): void {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEY_PRESET, preset);
  } catch {}
}

export class BroadcastAudioGainController {
  private audioCtx: AudioContext | null = null;
  private boundElement: HTMLMediaElement | null = null;
  private mediaSource: MediaElementAudioSourceNode | null = null;
  private compressorNode: DynamicsCompressorNode | null = null;
  private gainNode: GainNode | null = null;
  private limiterNode: DynamicsCompressorNode | null = null;
  private analyserNode: AnalyserNode | null = null;
  private timeDomainBuffer: Float32Array<ArrayBuffer> | null = null;

  private preset: AudioNormPreset = loadSavedAudioNormPreset();
  private currentGain = 1.0;
  private smoothedInputDb = -24;
  private activeChannelKey = 'default';
  private channelGainCache = new Map<string, number>();
  private channelSwitchFadeUntil = 0;

  private meterTimer: ReturnType<typeof setInterval> | null = null;
  private onMetricsCallback: ((metrics: AudioGainMetrics) => void) | null = null;

  constructor(onMetrics?: (metrics: AudioGainMetrics) => void) {
    this.onMetricsCallback = onMetrics || null;
    this.loadChannelGainCache();
  }

  private loadChannelGainCache(): void {
    if (typeof window === 'undefined') return;
    try {
      const raw = localStorage.getItem(STORAGE_KEY_CHANNEL_GAINS);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, number>;
      Object.entries(parsed).forEach(([k, v]) => {
        if (typeof v === 'number' && Number.isFinite(v) && v >= 0.2 && v <= 2.5) {
          this.channelGainCache.set(k, v);
        }
      });
    } catch {}
  }

  private persistChannelGainCache(): void {
    if (typeof window === 'undefined') return;
    try {
      const obj: Record<string, number> = {};
      // Keep most recent 120 channels to avoid localStorage bloat
      const entries = Array.from(this.channelGainCache.entries()).slice(-120);
      for (const [k, v] of entries) {
        obj[k] = Number(v.toFixed(3));
      }
      localStorage.setItem(STORAGE_KEY_CHANNEL_GAINS, JSON.stringify(obj));
    } catch {}
  }

  public isElementBound(el: HTMLMediaElement | null): boolean {
    return Boolean(el && this.boundElement === el && this.mediaSource);
  }

  public getPreset(): AudioNormPreset {
    return this.preset;
  }

  public setPreset(nextPreset: AudioNormPreset): void {
    this.preset = nextPreset;
    saveAudioNormPreset(nextPreset);
    this.applyImmediateGraphSettings();
    this.emitMetrics();
  }

  public cyclePreset(): AudioNormPreset {
    const order: AudioNormPreset[] = ['broadcast', 'night', 'boost', 'off'];
    const idx = order.indexOf(this.preset);
    const next = order[(idx + 1) % order.length];
    this.setPreset(next);
    return next;
  }

  /**
   * Call whenever active channel or ad break changes so gain ramps smoothly
   * and applies any learned calibration for that channel before loudness spikes hit.
   */
  public notifyChannelSwitch(channelKey: string): void {
    const safeKey = channelKey || 'default';
    this.activeChannelKey = safeKey;
    const cached = this.channelGainCache.get(safeKey);
    const initialGain =
      this.preset === 'off' ? 1.0 : cached !== undefined ? Math.min(1.35, cached) : 0.85;

    // Brief 350ms anti-jump soft fade-in envelope on every channel change
    this.channelSwitchFadeUntil = Date.now() + 350;
    this.currentGain = initialGain;

    if (this.audioCtx && this.gainNode) {
      const now = this.audioCtx.currentTime;
      const attenuatedStart = Math.max(0.25, initialGain * 0.55);
      try {
        this.gainNode.gain.cancelScheduledValues(now);
        this.gainNode.gain.setValueAtTime(attenuatedStart, now);
        this.gainNode.gain.setTargetAtTime(initialGain, now + 0.02, 0.14);
      } catch {}
    }

    this.emitMetrics();
  }

  /**
   * Attach Web Audio DSP graph to a CORS-safe / MSE / same-origin HTMLMediaElement.
   * Note: createMediaElementSource binds an element permanently to its AudioContext,
   * so callers should only attach when the element is playing CORS-safe / MSE media.
   */
  public attachToMediaElement(el: HTMLMediaElement): boolean {
    if (typeof window === 'undefined') return false;
    if (this.boundElement === el && this.mediaSource) {
      void this.resumeIfSuspended();
      return true;
    }

    // If a different element was previously bound, tear down cleanly
    if (this.boundElement && this.boundElement !== el) {
      this.destroy();
    }

    const AudioCtx =
      window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      const ctx = this.audioCtx || new AudioCtx();
      this.audioCtx = ctx;

      const source = ctx.createMediaElementSource(el);
      const compressor = ctx.createDynamicsCompressor();
      const gain = ctx.createGain();
      const limiter = ctx.createDynamicsCompressor();
      const analyser = ctx.createAnalyser();

      analyser.fftSize = 1024;
      analyser.smoothingTimeConstant = 0.75;

      // Primary broadcast AGC compressor (evens out quiet speech vs loud music/ads)
      compressor.threshold.value = -22;
      compressor.knee.value = 14;
      compressor.ratio.value = 5.5;
      compressor.attack.value = 0.008;
      compressor.release.value = 0.24;

      // Safety brickwall peak limiter (prevents clipping / sudden spikes above -2 dB)
      limiter.threshold.value = -2.0;
      limiter.knee.value = 0;
      limiter.ratio.value = 20;
      limiter.attack.value = 0.002;
      limiter.release.value = 0.08;

      const initialGain = this.preset === 'off' ? 1.0 : this.channelGainCache.get(this.activeChannelKey) ?? 0.95;
      this.currentGain = initialGain;
      gain.gain.value = initialGain;

      source.connect(compressor);
      compressor.connect(gain);
      gain.connect(limiter);
      limiter.connect(analyser);
      analyser.connect(ctx.destination);

      this.boundElement = el;
      this.mediaSource = source;
      this.compressorNode = compressor;
      this.gainNode = gain;
      this.limiterNode = limiter;
      this.analyserNode = analyser;
      this.timeDomainBuffer = new Float32Array(new ArrayBuffer(analyser.fftSize * 4));

      this.applyImmediateGraphSettings();
      this.startMeterLoop();
      void this.resumeIfSuspended();
      this.emitMetrics();
      return true;
    } catch (err) {
      console.warn('[AudioGainControl] Unable to attach Web Audio graph, using fallback gain:', err);
      return false;
    }
  }

  public async resumeIfSuspended(): Promise<void> {
    if (this.audioCtx && this.audioCtx.state === 'suspended') {
      try {
        await this.audioCtx.resume();
      } catch {}
    }
  }

  /**
   * Computes normalized element volume for streams that cannot attach Web Audio DSP
   * (e.g. YouTube embeds or direct non-CORS external MP4 URLs).
   */
  public getNormalizedFallbackVolume(userVolume: number, isMuted: boolean): number {
    if (isMuted || userVolume <= 0) return 0;
    const clampedUser = Math.min(1, Math.max(0, userVolume));
    if (this.preset === 'off') return clampedUser;

    const cached = this.channelGainCache.get(this.activeChannelKey) ?? 1.0;
    const presetScale = this.preset === 'night' ? 0.72 : this.preset === 'boost' ? 1.0 : 0.88;
    const effectiveScale = Math.min(1.0, Math.max(0.35, cached * presetScale));
    return Math.min(1, Math.max(0, Number((clampedUser * effectiveScale).toFixed(3))));
  }

  private applyImmediateGraphSettings(): void {
    if (!this.audioCtx || !this.compressorNode || !this.gainNode) return;
    const now = this.audioCtx.currentTime;

    if (this.preset === 'off') {
      // Unity pass-through
      this.compressorNode.ratio.setTargetAtTime(1, now, 0.05);
      this.compressorNode.threshold.setTargetAtTime(0, now, 0.05);
      this.currentGain = 1.0;
      this.gainNode.gain.setTargetAtTime(1.0, now, 0.08);
      return;
    }

    if (this.preset === 'night') {
      this.compressorNode.threshold.setTargetAtTime(-28, now, 0.05);
      this.compressorNode.ratio.setTargetAtTime(7.5, now, 0.05);
    } else if (this.preset === 'boost') {
      this.compressorNode.threshold.setTargetAtTime(-18, now, 0.05);
      this.compressorNode.ratio.setTargetAtTime(4.5, now, 0.05);
    } else {
      // Standard Broadcast (-18 dBFS target)
      this.compressorNode.threshold.setTargetAtTime(-22, now, 0.05);
      this.compressorNode.ratio.setTargetAtTime(5.5, now, 0.05);
    }
  }

  private startMeterLoop(): void {
    if (this.meterTimer) return;
    this.meterTimer = setInterval(() => {
      this.sampleAndAdjustGain();
    }, 140);
  }

  private sampleAndAdjustGain(): void {
    if (!this.analyserNode || !this.timeDomainBuffer || !this.audioCtx || !this.gainNode) return;

    const el = this.boundElement;
    if (!el || el.paused || el.muted || el.volume === 0) {
      this.emitMetrics();
      return;
    }

    if (this.audioCtx.state === 'suspended') {
      return;
    }

    this.analyserNode.getFloatTimeDomainData(this.timeDomainBuffer);
    let sumSq = 0;
    const len = this.timeDomainBuffer.length;
    for (let i = 0; i < len; i++) {
      const s = this.timeDomainBuffer[i];
      sumSq += s * s;
    }
    const rms = Math.sqrt(sumSq / len);
    const instDb = rms > 0.00001 ? Math.max(-60, Math.min(0, 20 * Math.log10(rms))) : -60;

    // Smooth RMS detector
    this.smoothedInputDb = this.smoothedInputDb * 0.72 + instDb * 0.28;

    if (this.preset === 'off' || Date.now() < this.channelSwitchFadeUntil) {
      this.emitMetrics();
      return;
    }

    // Noise gate: do not boost silence / quiet pauses
    if (instDb < -50) {
      this.emitMetrics();
      return;
    }

    const targetDb = PRESET_TARGET_DB[this.preset];
    const errorDb = targetDb - this.smoothedInputDb;

    // Deadband +/- 1.5 dB so steady streams stay rock-solid without gain hunting
    if (Math.abs(errorDb) > 1.5) {
      const desiredFactor = Math.pow(10, errorDb / 20);
      const maxGain = this.preset === 'boost' ? 2.4 : this.preset === 'night' ? 1.55 : 2.0;
      const minGain = 0.25;
      const nextRaw = this.currentGain * Math.pow(desiredFactor, 0.28);
      const clampedNext = Math.min(maxGain, Math.max(minGain, nextRaw));

      // Fast attack when cutting loudness spikes, gentle release when raising quiet streams
      const timeConstant = clampedNext < this.currentGain ? 0.09 : 0.65;
      this.currentGain = clampedNext;

      try {
        this.gainNode.gain.setTargetAtTime(clampedNext, this.audioCtx.currentTime, timeConstant);
      } catch {}

      // Save learned channel gain slowly
      const prevCached = this.channelGainCache.get(this.activeChannelKey) ?? clampedNext;
      const updatedCache = prevCached * 0.75 + clampedNext * 0.25;
      this.channelGainCache.set(this.activeChannelKey, updatedCache);
      if (Math.random() < 0.15) {
        this.persistChannelGainCache();
      }
    }

    this.emitMetrics();
  }

  private emitMetrics(): void {
    if (!this.onMetricsCallback) return;
    const gainDb = this.currentGain > 0 ? 20 * Math.log10(this.currentGain) : -60;
    const reduction = this.compressorNode ? Number(this.compressorNode.reduction.toFixed(1)) : 0;
    this.onMetricsCallback({
      enabled: this.preset !== 'off',
      preset: this.preset,
      dspActive: Boolean(this.mediaSource && this.audioCtx?.state === 'running'),
      inputDb: Number(this.smoothedInputDb.toFixed(1)),
      currentGain: Number(this.currentGain.toFixed(2)),
      gainDb: Number(gainDb.toFixed(1)),
      compressionReductionDb: reduction,
      targetDb: PRESET_TARGET_DB[this.preset],
      channelCalibratedCount: this.channelGainCache.size,
    });
  }

  public destroy(): void {
    if (this.meterTimer) {
      clearInterval(this.meterTimer);
      this.meterTimer = null;
    }
    this.persistChannelGainCache();
    try {
      this.mediaSource?.disconnect();
      this.compressorNode?.disconnect();
      this.gainNode?.disconnect();
      this.limiterNode?.disconnect();
      this.analyserNode?.disconnect();
    } catch {}
    if (this.audioCtx) {
      try {
        void this.audioCtx.close();
      } catch {}
    }
    this.audioCtx = null;
    this.boundElement = null;
    this.mediaSource = null;
    this.compressorNode = null;
    this.gainNode = null;
    this.limiterNode = null;
    this.analyserNode = null;
    this.timeDomainBuffer = null;
  }
}
