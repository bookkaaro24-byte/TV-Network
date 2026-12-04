/**
 * APEX DIGITAL TV - PHASE 3.3.18
 * Multi-Rendition ABR Media Pipeline & FFmpeg 4.4.2 Muxer
 * Target: Channel 999 - Apex Staging Pilot HD
 */

import { spawn, ChildProcess } from 'child_process';
import fs from 'fs';
import path from 'path';
import { AtomicPublisher } from '../atomicPublisher';
import { AbrSegmenter } from './abrSegmenter';
import { ABR_PROFILES, ORDERED_ABR_VARIANT_IDS } from './abrProfiles';
import { WorkerHealthMonitor } from '../workerHealth';
import { STAGING_CONFIG } from '../config';
import { SegmentMetadata } from '../types';

export class AbrMediaPipeline {
  private publisher: AtomicPublisher;
  private segmenter: AbrSegmenter;
  private healthMonitor: WorkerHealthMonitor | null = null;
  private isEncodingActive: boolean = false;
  private currentChildProcess: ChildProcess | null = null;
  private currentPtsEpoch: number = 0;
  private currentFeed: 'primary' | 'slate' | 'live' = 'primary';
  private totalSegmentsProduced: number = 0;
  private loopInterval: NodeJS.Timeout | null = null;

  constructor(
    publisher: AtomicPublisher,
    segmenter: AbrSegmenter,
    healthMonitor?: WorkerHealthMonitor
  ) {
    this.publisher = publisher;
    this.segmenter = segmenter;
    this.healthMonitor = healthMonitor || null;
  }

  public isBusy(): boolean {
    return this.isEncodingActive;
  }

  public setFeed(feed: 'primary' | 'slate' | 'live'): void {
    this.currentFeed = feed;
  }

  public getCurrentFeed(): string {
    return this.currentFeed;
  }

  public getTotalSegments(): number {
    return this.totalSegmentsProduced;
  }

  /**
   * Produces a synchronized multi-rendition segment set across all 4 ABR variants
   */
  public async produceMultiVariantSegment(forceDiscontinuity: boolean = false): Promise<Record<string, SegmentMetadata>> {
    if (this.isEncodingActive) {
      throw new Error('[AbrMediaPipeline] Encoder busy: concurrent ABR segment generation rejected (ABR-20)');
    }

    this.isEncodingActive = true;
    if (this.healthMonitor) {
      this.healthMonitor.setFfmpegStatus('encoding');
    }

    const currentSeq = this.segmenter.getMediaSequence() + 
      (this.segmenter.getVariantState('720p')?.activeWindow.length || 0);

    const targetFilename = `segment_${currentSeq}.ts`;
    const tempPrefix = `.tmp_abr_${currentSeq}_${Date.now()}`;

    // Calculate PTS
    const ptsStart = this.currentPtsEpoch;
    const ptsEnd = (ptsStart + STAGING_CONFIG.segmentDurationTicks) % 8589934592;
    this.currentPtsEpoch = ptsEnd;

    // Temporary file paths for each variant
    const baseDir = this.publisher.getTargetDir();
    const tempFilePaths: Record<string, string> = {};
    for (const vId of ORDERED_ABR_VARIANT_IDS) {
      const vDir = path.join(baseDir, vId);
      if (!fs.existsSync(vDir)) fs.mkdirSync(vDir, { recursive: true });
      tempFilePaths[vId] = path.join(vDir, `${tempPrefix}_${vId}.ts`);
    }

    const isSlate = this.currentFeed === 'slate';
    const audioFreq = isSlate ? 1000 : 440;

    // Build single-pass multi-output FFmpeg command
    // Using filter_complex to generate 4 distinct scaled renditions with unified PTS and closed GOP
    const filterComplex = [
      `[0:v]split=4[v360_in][v480_in][v720_in][v1080_in]`,
      `[v360_in]scale=640:360[v360]`,
      `[v480_in]scale=854:480[v480]`,
      `[v720_in]scale=1280:720[v720]`,
      `[v1080_in]null[v1080]`,
    ].join(';');

    const ffmpegArgs = [
      '-y',
      '-v', 'error',
      '-threads', '2', // Strict CPU bounding for 2-vCPU environment
      '-f', 'lavfi',
      '-i', 'testsrc2=size=1920x1080:rate=30:duration=2.0',
      '-f', 'lavfi',
      '-i', `sine=frequency=${audioFreq}:sample_rate=48000:duration=2.0`,
      '-filter_complex', filterComplex,

      // Variant 0: 360p
      '-map', '[v360]', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '600k',
      '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-flags', '+cgop',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '64k', '-ar', '48000', '-ac', '2',
      '-f', 'mpegts',
      '-mpegts_start_pid', '256', '-mpegts_pmt_start_pid', '4096',
      '-pcr_period', '20', '-pat_period', '0.1', '-mpegts_flags', '+resend_headers',
      tempFilePaths['360p'],

      // Variant 1: 480p
      '-map', '[v480]', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '1000k',
      '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-flags', '+cgop',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '96k', '-ar', '48000', '-ac', '2',
      '-f', 'mpegts',
      '-mpegts_start_pid', '256', '-mpegts_pmt_start_pid', '4096',
      '-pcr_period', '20', '-pat_period', '0.1', '-mpegts_flags', '+resend_headers',
      tempFilePaths['480p'],

      // Variant 2: 720p
      '-map', '[v720]', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '2000k',
      '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-flags', '+cgop',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      '-f', 'mpegts',
      '-mpegts_start_pid', '256', '-mpegts_pmt_start_pid', '4096',
      '-pcr_period', '20', '-pat_period', '0.1', '-mpegts_flags', '+resend_headers',
      tempFilePaths['720p'],

      // Variant 3: 1080p
      '-map', '[v1080]', '-map', '1:a',
      '-c:v', 'libx264', '-preset', 'ultrafast', '-b:v', '3500k',
      '-g', '60', '-keyint_min', '60', '-sc_threshold', '0', '-flags', '+cgop',
      '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2',
      '-f', 'mpegts',
      '-mpegts_start_pid', '256', '-mpegts_pmt_start_pid', '4096',
      '-pcr_period', '20', '-pat_period', '0.1', '-mpegts_flags', '+resend_headers',
      tempFilePaths['1080p'],
    ];

    try {
      await this.executeFfmpegSubprocess(ffmpegArgs);

      const resultSegments: Record<string, SegmentMetadata> = {};

      for (const vId of ORDERED_ABR_VARIANT_IDS) {
        const tempPath = tempFilePaths[vId];
        const stat = fs.statSync(tempPath);
        if (stat.size === 0) {
          throw new Error(`Variant ${vId} generated zero bytes: ${tempPath}`);
        }

        // Atomically publish into variant directory
        const destRelPath = path.join(vId, targetFilename);
        this.publisher.publishBinaryFile(tempPath, destRelPath);

        // Also publish to root if primary (720p) for legacy single-track compatibility
        if (vId === '720p') {
          const rootTemp = path.join(baseDir, `${tempPrefix}_root.ts`);
          fs.copyFileSync(path.join(baseDir, destRelPath), rootTemp);
          this.publisher.publishBinaryFile(rootTemp, targetFilename);
        }

        resultSegments[vId] = {
          sequenceNumber: currentSeq,
          filename: targetFilename,
          durationSec: 2.0,
          ptsStart,
          ptsEnd,
          audioPackets: 94,
          audioSamples: 96256,
          isDiscontinuity: forceDiscontinuity,
          createdAt: Date.now(),
          fileSizeBytes: stat.size,
          sourceType: this.currentFeed,
        };
      }

      // Commit to segmenter and atomically publish variant playlists + master playlist
      this.segmenter.commitMultiVariantSegments(resultSegments, forceDiscontinuity);
      this.totalSegmentsProduced += 1;

      if (this.healthMonitor) {
        this.healthMonitor.recordSegmentPublished(currentSeq, targetFilename);
        this.healthMonitor.recordPlaylistPublished();
        this.healthMonitor.setFfmpegStatus('idle');
      }

      return resultSegments;
    } catch (err: any) {
      // Clean up temporary scratch files on error
      for (const vId of ORDERED_ABR_VARIANT_IDS) {
        const tempPath = tempFilePaths[vId];
        if (fs.existsSync(tempPath)) {
          try { fs.unlinkSync(tempPath); } catch {}
        }
      }
      if (this.healthMonitor) {
        this.healthMonitor.setFfmpegStatus('failed');
      }
      throw err;
    } finally {
      this.isEncodingActive = false;
      this.currentChildProcess = null;
    }
  }

  private executeFfmpegSubprocess(args: string[]): Promise<void> {
    return new Promise((resolve, reject) => {
      let stderrOutput = '';
      const proc = spawn('ffmpeg', args, { stdio: ['ignore', 'pipe', 'pipe'] });
      this.currentChildProcess = proc;

      const timeoutTimer = setTimeout(() => {
        try { proc.kill('SIGKILL'); } catch {}
        reject(new Error('[AbrMediaPipeline] FFmpeg execution timed out (bounded limit exceeded)'));
      }, 8000);

      proc.stderr.on('data', chunk => { stderrOutput += chunk.toString(); });

      proc.on('close', code => {
        clearTimeout(timeoutTimer);
        this.currentChildProcess = null;
        if (code === 0) {
          resolve();
        } else {
          reject(new Error(`[AbrMediaPipeline] FFmpeg failed with exit code ${code}: ${stderrOutput.slice(-300)}`));
        }
      });

      proc.on('error', err => {
        clearTimeout(timeoutTimer);
        this.currentChildProcess = null;
        reject(err);
      });
    });
  }

  public async stop(): Promise<void> {
    if (this.loopInterval) {
      clearInterval(this.loopInterval);
      this.loopInterval = null;
    }
    if (this.currentChildProcess) {
      try {
        this.currentChildProcess.kill('SIGKILL');
      } catch {}
      this.currentChildProcess = null;
    }
    this.isEncodingActive = false;
  }
}
