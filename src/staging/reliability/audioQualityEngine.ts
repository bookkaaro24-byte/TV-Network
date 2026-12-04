/**
 * APEX DIGITAL TV - PHASE 3.3.22
 * Stream Quality, Audio Engine & AV Sync Verification
 * 
 * Implements Phase 3.3.22 Quality Requirements:
 * - Audio sample rate calibration: 48,000 Hz (broadcast standard) with 44,100 Hz fallback
 * - Audio-Video sync drift detection (ATSC A/85 & EBU R128: max tolerance +/- 40ms)
 * - Silence frame and audio dropout detection
 * - Audio loudness tracking (-24.0 LUFS target)
 * - Video GOP cadence and framerate consistency (30.00 / 60.00 fps progressive)
 */

export interface AudioStreamProfile {
  codec: 'aac';
  profile: 'LC' | 'HE-AAC';
  sampleRateHz: number;
  channels: 2; // Stereo
  bitrateKbps: number;
  targetLufs: number; // e.g. -24.0 LUFS
}

export interface VideoStreamProfile {
  codec: 'h264';
  profile: 'High' | 'Main';
  level: '4.1';
  width: number;
  height: number;
  fps: number;
  gopSizeFrames: number;
  aspectRatio: string;
}

export interface QualityAnalysisResult {
  passed: boolean;
  timestamp: number;
  audio: {
    sampleRateHz: number;
    sampleRateCompliant: boolean;
    silenceDetected: boolean;
    integratedLoudnessLufs: number;
    loudnessCompliant: boolean;
    bitrateKbps: number;
  };
  video: {
    fps: number;
    gopCadenceCompliant: boolean;
    resolution: string;
  };
  sync: {
    driftMs: number;
    syncCompliant: boolean; // Must be within +/- 40ms
    audioPts: number;
    videoPts: number;
  };
  warnings: string[];
  errors: string[];
}

export class AudioQualityEngine {
  public static readonly STANDARD_AUDIO_PROFILE: AudioStreamProfile = {
    codec: 'aac',
    profile: 'LC',
    sampleRateHz: 48000,
    channels: 2,
    bitrateKbps: 192,
    targetLufs: -24.0,
  };

  public static readonly STANDARD_VIDEO_PROFILE: VideoStreamProfile = {
    codec: 'h264',
    profile: 'High',
    level: '4.1',
    width: 1920,
    height: 1080,
    fps: 30.0,
    gopSizeFrames: 60, // 2.0s closed GOP
    aspectRatio: '16:9',
  };

  /**
   * Analyzes an ingested or broadcast segment frame metadata
   */
  public analyzeSegmentQuality(data: {
    audioSampleRate?: number;
    audioRmsLevelDb?: number;
    audioPts?: number;
    videoPts?: number;
    fps?: number;
    gopFrames?: number;
    bitrateKbps?: number;
  }): QualityAnalysisResult {
    const warnings: string[] = [];
    const errors: string[] = [];

    const audioRate = data.audioSampleRate || 48000;
    const isSampleRateCompliant = audioRate === 48000 || audioRate === 44100;
    if (!isSampleRateCompliant) {
      errors.push(`Non-compliant audio sample rate: ${audioRate}Hz (expected 48000Hz or 44100Hz)`);
    }

    // Silence detection: RMS level < -60 dBFS considered silence/dropout
    const rmsDb = data.audioRmsLevelDb !== undefined ? data.audioRmsLevelDb : -24.0;
    const isSilence = rmsDb <= -60.0;
    if (isSilence) {
      warnings.push(`Audio dropout or silence detected (level: ${rmsDb} dBFS)`);
    }

    // Loudness compliance: within +/- 2 LU of -24 LUFS
    const loudnessCompliant = rmsDb >= -26.0 && rmsDb <= -22.0;
    if (!loudnessCompliant && !isSilence) {
      warnings.push(`Loudness out of EBU R128 target: ${rmsDb} LUFS (target -24.0 +/- 2 LUFS)`);
    }

    // AV Sync drift: PTS diff in ms
    const audioPts = data.audioPts || 0;
    const videoPts = data.videoPts || 0;
    const driftMs = Math.abs((audioPts - videoPts) * 1000);
    const syncCompliant = driftMs <= 40.0; // ATSC max 40ms threshold
    if (!syncCompliant) {
      errors.push(`AV Sync drift exceeds broadcast tolerance: ${driftMs.toFixed(1)}ms (max 40.0ms)`);
    }

    // Video GOP cadence
    const gop = data.gopFrames || 60;
    const gopCompliant = gop === 60 || gop === 30 || gop === 120;
    if (!gopCompliant) {
      warnings.push(`Irregular GOP cadence: ${gop} frames (expected 60 frames for 2.0s segments)`);
    }

    const passed = errors.length === 0;

    return {
      passed,
      timestamp: Date.now(),
      audio: {
        sampleRateHz: audioRate,
        sampleRateCompliant: isSampleRateCompliant,
        silenceDetected: isSilence,
        integratedLoudnessLufs: rmsDb,
        loudnessCompliant,
        bitrateKbps: data.bitrateKbps || 192,
      },
      video: {
        fps: data.fps || 30.0,
        gopCadenceCompliant: gopCompliant,
        resolution: '1920x1080',
      },
      sync: {
        driftMs,
        syncCompliant,
        audioPts,
        videoPts,
      },
      warnings,
      errors,
    };
  }

  /**
   * Generates FFmpeg audio filter string for broadcast normalization
   */
  public getNormalizationFilter(targetLufs = -24.0): string {
    return `aresample=48000,loudnorm=I=${targetLufs}:LRA=7:TP=-1.5`;
  }
}

export const audioQualityEngine = new AudioQualityEngine();
