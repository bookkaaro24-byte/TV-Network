/**
 * APEX DIGITAL TV - PHASE 3.3.15
 * Channel 999 Media Ingestion, FFmpeg 4.4.2 Muxer & Lifecycle Pipeline
 * 
 * Verifies & Enforces:
 * - Controlled subprocess lifecycle (spawning, tracking, graceful SIGTERM, bounded timeout, SIGKILL)
 * - Duplicate encoder prevention: Strict mutual exclusion per channel
 * - H.264 High Profile 4.1, Closed GOP N=60 (30.00 fps progressive * 2.0s)
 * - Calibrated AAC-LC 48.0 kHz duration for [94, 94, 94, 93] cadence
 * - MPEG-TS PIDs: Video 0x0100 (256), Audio 0x0101 (257), PMT 0x1000 (4096)
 * - Worker Health notification integration
 */

import { spawn, ChildProcess } from 'child_process';
import path from 'path';
import fs from 'fs';
import { STAGING_CONFIG } from './config';
import { SegmentMetadata } from './types';
import { AtomicPublisher } from './atomicPublisher';
import { StagingSegmenter } from './segmenter';
import { WorkerHealthMonitor } from './workerHealth';

export class MediaPipeline {
  private publisher: AtomicPublisher;
  private segmenter: StagingSegmenter;
  private healthMonitor: WorkerHealthMonitor | null = null;
  private isRunning: boolean = false;
  private isEncodingActive: boolean = false;
  private currentChildProcess: ChildProcess | null = null;
  private playoutTimer: NodeJS.Timeout | null = null;
  private currentFeed: 'primary' | 'slate' | 'live' = 'primary';
  private currentPtsEpoch: number = 0;
  private totalSegmentsProduced: number = 0;

  constructor(
    publisher: AtomicPublisher, 
    segmenter: StagingSegmenter, 
    healthMonitor?: WorkerHealthMonitor
  ) {
    this.publisher = publisher;
    this.segmenter = segmenter;
    this.healthMonitor = healthMonitor || null;
  }

  public setHealthMonitor(monitor: WorkerHealthMonitor): void {
    this.healthMonitor = monitor;
  }

  public getCurrentFeed(): 'primary' | 'slate' | 'live' {
    return this.currentFeed;
  }

  public getTotalSegments(): number {
    return this.totalSegmentsProduced;
  }

  public isPipelineRunning(): boolean {
    return this.isRunning;
  }

  public isEncoderActive(): boolean {
    return this.isEncodingActive;
  }

  /**
   * Switches the active feed (e.g. to emergency slate or back to primary)
   */
  public setFeed(feed: 'primary' | 'slate' | 'live'): void {
    console.log(`[MediaPipeline] Switching feed from ${this.currentFeed} to ${feed}`);
    this.currentFeed = feed;
  }

  /**
   * Starts continuous 24/7 background segment generation for Channel 999
   */
  public start(intervalMs: number = 2000): void {
    if (this.isRunning) return;
    this.isRunning = true;
    console.log(`[MediaPipeline] Starting Channel 999 playout pipeline at 127.0.0.1:8089...`);

    // Run first segment immediately, then on interval
    this.produceNextSegment().catch(err => {
      console.error('[MediaPipeline] Segment production error:', err.message);
    });

    this.playoutTimer = setInterval(() => {
      if (!this.isRunning) return;
      this.produceNextSegment().catch(err => {
        console.error('[MediaPipeline] Segment production error:', err.message);
      });
    }, intervalMs);
  }

  /**
   * Stops playout pipeline with bounded child process termination
   */
  public async stop(boundedTimeoutMs: number = 3000): Promise<void> {
    this.isRunning = false;
    if (this.playoutTimer) {
      clearInterval(this.playoutTimer);
      this.playoutTimer = null;
    }

    if (this.currentChildProcess && !this.currentChildProcess.killed) {
      console.log(`[MediaPipeline] Gracefully terminating active FFmpeg child process (PID: ${this.currentChildProcess.pid})...`);
      
      const proc = this.currentChildProcess;
      const terminated = await new Promise<boolean>((resolve) => {
        let timer: NodeJS.Timeout | null = setTimeout(() => {
          if (!proc.killed) {
            console.warn(`[MediaPipeline] FFmpeg PID ${proc.pid} did not exit in ${boundedTimeoutMs}ms. Issuing SIGKILL.`);
            try { proc.kill('SIGKILL'); } catch {}
          }
          resolve(true);
        }, boundedTimeoutMs);

        proc.once('exit', () => {
          if (timer) {
            clearTimeout(timer);
            timer = null;
          }
          resolve(true);
        });

        // Send graceful SIGTERM first
        try {
          proc.kill('SIGTERM');
        } catch {
          resolve(true);
        }
      });

      this.currentChildProcess = null;
      this.isEncodingActive = false;
      if (this.healthMonitor) {
        this.healthMonitor.setFfmpegStatus('terminated');
      }
    }

    console.log('[MediaPipeline] Channel 999 playout pipeline stopped.');
  }

  /**
   * Generates a single MPEG-2 TS segment using FFmpeg 4.4.2 with verified broadcast parameters
   * Enforces strict duplicate encoder prevention.
   */
  public async produceNextSegment(forceDiscontinuity: boolean = false): Promise<SegmentMetadata> {
    // Duplicate encoder protection: Enforce single active FFmpeg encode at any given moment
    if (this.isEncodingActive) {
      throw new Error('[MediaPipeline] Encoder busy: concurrent segment generation rejected');
    }

    this.isEncodingActive = true;
    if (this.healthMonitor) {
      this.healthMonitor.setFfmpegStatus('encoding');
    }

    const cyclePos = this.segmenter.getAacCycleIndex();
    const expectedAudioPackets = STAGING_CONFIG.audioPacketCadence[cyclePos];
    const expectedAudioSamples = expectedAudioPackets * STAGING_CONFIG.samplesPerPacket;

    const currentSeq = this.segmenter.getState().hlsMediaSequence + this.segmenter.getActiveWindow().length;
    const targetFilename = `segment_${currentSeq}.ts`;
    const tempFilename = `.tmp_${targetFilename}_${Date.now()}.ts`;
    const tempFilePath = path.join(STAGING_CONFIG.mediaDir, tempFilename);

    // Calculate PTS range in 90 kHz timebase
    const ptsStart = this.currentPtsEpoch;
    const ptsEnd = (ptsStart + STAGING_CONFIG.segmentDurationTicks) % 8589934592; // 33-bit rollover modulo
    this.currentPtsEpoch = ptsEnd;

    // Build FFmpeg command with exact broadcast flags
    const isSlate = this.currentFeed === 'slate';
    const titleText = isSlate 
      ? 'APEX STAGING CH 999 - EMERGENCY SLATE RECOVERY' 
      : 'APEX STAGING CH 999 - LIVE BROADCAST';
    
    const audioFreq = isSlate ? 1000 : 440;
    const toneVolume = isSlate ? 0.1 : 0.05;

    // Calibrated audio duration to produce exact AAC packet count
    const audioInputDurationSec = ((expectedAudioPackets - 1) * 1024) / 48000;

    // Resolve authentic broadcast video feed if available (avoids synthetic test pattern on primary/live)
    const uploadMaster = path.resolve(process.cwd(), 'uploads', 'master_broadcast_feed.mp4');
    const publicMaster = path.resolve(process.cwd(), 'public', 'master_broadcast_feed.mp4');
    const authenticFeedPath =
      fs.existsSync(uploadMaster) && fs.statSync(uploadMaster).size > 500_000
        ? uploadMaster
        : fs.existsSync(publicMaster) && fs.statSync(publicMaster).size > 500_000
        ? publicMaster
        : null;

    const useAuthenticVideo = !isSlate && authenticFeedPath !== null;
    const seekOffsetSec = (currentSeq * STAGING_CONFIG.segmentDurationSec) % 50;

    const ffmpegArgs = useAuthenticVideo
      ? [
          '-y',
          '-v', 'error',
          '-ss', String(seekOffsetSec),
          '-t', String(STAGING_CONFIG.segmentDurationSec),
          '-i', authenticFeedPath!,
          '-f', 'lavfi',
          '-i', `anullsrc=channel_layout=stereo:sample_rate=48000:duration=${audioInputDurationSec}`,
          '-filter_complex',
          `[0:v]scale=1920:1080:force_original_aspect_ratio=decrease,pad=1920:1080:(ow-iw)/2:(oh-ih)/2,fps=30[v_out];[1:a]aresample=48000[a_out]`,
          '-map', '[v_out]',
          '-map', '[a_out]',
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-profile:v', 'high',
          '-level:v', '4.1',
          '-g', '60',
          '-keyint_min', '60',
          '-sc_threshold', '0',
          '-flags', '+cgop',
          '-b:v', '2500k',
          '-minrate', '2500k',
          '-maxrate', '2500k',
          '-bufsize', '5000k',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-ar', '48000',
          '-ac', '2',
          '-f', 'mpegts',
          '-mpegts_start_pid', String(STAGING_CONFIG.pids.video),
          '-mpegts_pmt_start_pid', String(STAGING_CONFIG.pids.pmt),
          '-pcr_period', String(STAGING_CONFIG.pcrPeriodMs),
          '-pat_period', String(STAGING_CONFIG.patPeriodSec),
          '-mpegts_flags', '+resend_headers',
          tempFilePath,
        ]
      : [
          '-y',
          '-v', 'error',
          '-f', 'lavfi',
          '-i', `color=c=#0f172a:s=1920x1080:r=30:d=2.0`,
          '-f', 'lavfi',
          '-i', `sine=frequency=${audioFreq}:sample_rate=48000:duration=${audioInputDurationSec}`,
          '-filter_complex',
          `[0:v]drawtext=text='${titleText}':fontcolor=white:fontsize=36:box=1:boxcolor=black@0.6:boxborderw=10:x=(w-text_w)/2:y=120,drawtext=text='SEQ ${currentSeq} | TS %{pts\\:hms}':fontcolor=yellow:fontsize=28:box=1:boxcolor=black@0.6:boxborderw=8:x=(w-text_w)/2:y=180[v_out];[1:a]volume=${toneVolume}[a_out]`,
          '-map', '[v_out]',
          '-map', '[a_out]',
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-profile:v', 'high',
          '-level:v', '4.1',
          '-g', '60',
          '-keyint_min', '60',
          '-sc_threshold', '0',
          '-flags', '+cgop',
          '-b:v', '2500k',
          '-minrate', '2500k',
          '-maxrate', '2500k',
          '-bufsize', '5000k',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-ar', '48000',
          '-ac', '2',
          '-f', 'mpegts',
          '-mpegts_start_pid', String(STAGING_CONFIG.pids.video),
          '-mpegts_pmt_start_pid', String(STAGING_CONFIG.pids.pmt),
          '-pcr_period', String(STAGING_CONFIG.pcrPeriodMs),
          '-pat_period', String(STAGING_CONFIG.patPeriodSec),
          '-mpegts_flags', '+resend_headers',
          tempFilePath,
        ];

    try {
      await this.executeFfmpegSubprocess(ffmpegArgs);

      const fileStats = fs.statSync(tempFilePath);
      if (fileStats.size === 0) {
        throw new Error(`Generated segment is zero bytes: ${tempFilePath}`);
      }

      // Atomically publish binary MPEG-TS segment
      this.publisher.publishBinaryFile(tempFilePath, targetFilename);

      const segmentMetadata: SegmentMetadata = {
        sequenceNumber: currentSeq,
        filename: targetFilename,
        durationSec: STAGING_CONFIG.segmentDurationSec,
        ptsStart,
        ptsEnd,
        audioPackets: expectedAudioPackets,
        audioSamples: expectedAudioSamples,
        isDiscontinuity: forceDiscontinuity,
        createdAt: Date.now(),
        fileSizeBytes: fileStats.size,
        sourceType: this.currentFeed,
      };

      // Commit to segmenter and publish playlist.m3u8 atomically
      this.segmenter.commitSegment(segmentMetadata);
      this.totalSegmentsProduced += 1;

      if (this.healthMonitor) {
        this.healthMonitor.recordSegmentPublished(currentSeq, targetFilename);
        this.healthMonitor.recordPlaylistPublished();
        this.healthMonitor.setFfmpegStatus('idle');
      }

      return segmentMetadata;
    } catch (err: any) {
      // Clean up orphaned temp file on failure
      try {
        if (fs.existsSync(tempFilePath)) {
          fs.unlinkSync(tempFilePath);
        }
      } catch {}

      if (this.healthMonitor) {
        this.healthMonitor.setFfmpegStatus('failed');
      }
      throw err;
    } finally {
      this.isEncodingActive = false;
      this.currentChildProcess = null;
    }
  }

  /**
   * Spawns FFmpeg as a tracked child process with structured exit-code handling
   */
  private executeFfmpegSubprocess(args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      const child = spawn('ffmpeg', args, {
        stdio: ['ignore', 'ignore', 'pipe'],
      });

      this.currentChildProcess = child;
      let stderrOutput = '';

      child.stderr?.on('data', (chunk) => {
        stderrOutput += chunk.toString();
        // Prevent buffer bloat
        if (stderrOutput.length > 8192) {
          stderrOutput = stderrOutput.substring(stderrOutput.length - 8192);
        }
      });

      child.on('error', (err) => {
        this.currentChildProcess = null;
        reject(new Error(`Failed to spawn FFmpeg process: ${err.message}`));
      });

      child.on('exit', (code, signal) => {
        this.currentChildProcess = null;
        if (code === 0) {
          resolve();
        } else {
          const detail = signal ? `killed with signal ${signal}` : `exited with code ${code}`;
          reject(new Error(`FFmpeg ${detail}: ${stderrOutput.trim()}`));
        }
      });
    });
  }
}
