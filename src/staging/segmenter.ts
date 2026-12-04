/**
 * APEX DIGITAL TV - PHASE 3.3.15
 * Channel 999 HLS Segmenter & Five-Variable State Engine
 * 
 * Implements:
 * - RFC 8216 §6.2.2 Sliding Playlist Management
 * - RFC 8216 §4.3.2.3 Discontinuity Sequence Semantics
 * - Five-Variable State Separation (Database Highwater vs HLS Sequence vs Master Clock)
 * - 4-Segment Periodic AAC Cadence Management
 * - Disk Retention Buffer (30 segments on disk) with Active-Window Deletion Protection
 * - Safe Warm & Cold Recovery from Disk
 */

import fs from 'fs';
import path from 'path';
import { STAGING_CONFIG } from './config';
import { SegmentMetadata, StagingFiveVariableState } from './types';
import { AtomicPublisher } from './atomicPublisher';

export class StagingSegmenter {
  private publisher: AtomicPublisher;

  // The Five Independent State Variables
  private allocatedIdentifierHighwater: number;
  private hlsMediaSequence: number;
  private lastPublishedSegment: SegmentMetadata | null = null;
  private discontinuitySequence: number;
  private mediaTimestampEpoch: number;

  // Sliding Window (9 visible segments in M3U8)
  private activeWindow: SegmentMetadata[] = [];

  // Retention Buffer (All segments currently preserved on disk, up to 30)
  private retainedSegments: SegmentMetadata[] = [];

  // AAC 4-segment cycle index: 0 -> 94 pkts, 1 -> 94 pkts, 2 -> 94 pkts, 3 -> 93 pkts
  private aacCycleIndex: number = 0;

  constructor(publisher: AtomicPublisher, initialSequence: number = 1001) {
    this.publisher = publisher;

    // Initialize 5 independent state variables
    this.allocatedIdentifierHighwater = 50000; // Simulated DB transaction highwater
    this.hlsMediaSequence = initialSequence;
    this.discontinuitySequence = 0;
    this.mediaTimestampEpoch = 0; // Master 90 kHz timebase base
  }

  /**
   * Returns current snapshot of the 5 independent state variables
   */
  public getState(): StagingFiveVariableState {
    return {
      allocatedIdentifierHighwater: this.allocatedIdentifierHighwater,
      hlsMediaSequence: this.hlsMediaSequence,
      lastPublishedSegment: this.lastPublishedSegment,
      discontinuitySequence: this.discontinuitySequence,
      mediaTimestampEpoch: this.mediaTimestampEpoch,
    };
  }

  public getActiveWindow(): SegmentMetadata[] {
    return [...this.activeWindow];
  }

  public getRetainedSegments(): SegmentMetadata[] {
    return [...this.retainedSegments];
  }

  public getAacCycleIndex(): number {
    return this.aacCycleIndex;
  }

  /**
   * Simulates a database lease jump (e.g. 50 IDs skipped during restart)
   * Must NOT affect hlsMediaSequence (Demonstrates strict 5-variable decoupling)
   */
  public simulateDatabaseLeaseJump(count: number = 50): number {
    this.allocatedIdentifierHighwater += count;
    return this.allocatedIdentifierHighwater;
  }

  /**
   * Commits a newly encoded segment to the playout timeline:
   * 1. Appends to retained segments list and active window
   * 2. Evicts oldest segment from window when size > 9
   * 3. Increments hlsMediaSequence by +1 upon eviction
   * 4. Updates discontinuitySequence IF the evicted segment had isDiscontinuity=true
   * 5. Atomically generates and publishes playlist.m3u8
   * 6. Purges segments older than retention budget (30 segments) from disk
   *    (Guarantees active-window segments are NEVER deleted)
   */
  public commitSegment(segment: SegmentMetadata): void {
    // 1. Advance AAC 4-segment cycle index
    this.aacCycleIndex = (this.aacCycleIndex + 1) % STAGING_CONFIG.audioPacketCadence.length;

    // 2. Add to active window and disk retention buffer
    this.activeWindow.push(segment);
    this.retainedSegments.push(segment);
    this.lastPublishedSegment = segment;

    // Also advance DB transaction simulation
    this.allocatedIdentifierHighwater += 1;

    // 3. Slide the window if it exceeds slidingWindowSegments (9)
    if (this.activeWindow.length > STAGING_CONFIG.slidingWindowSegments) {
      const evictedSegment = this.activeWindow.shift()!;
      
      // RFC 8216 §6.2.2: Media sequence increments by exactly 1 when top segment removed
      this.hlsMediaSequence += 1;

      // RFC 8216 §4.3.2.3: If evicted segment was preceded by EXT-X-DISCONTINUITY,
      // the discontinuity sequence MUST increment by 1
      if (evictedSegment.isDiscontinuity) {
        this.discontinuitySequence += 1;
      }
    }

    // 4. Generate and publish updated playlist.m3u8 atomically
    this.publishPlaylist();

    // 5. Purge segments exceeding diskRetentionSegments (30 segments = 60s retention)
    this.purgeStaleSegments();
  }

  /**
   * Generates RFC 8216 compliant M3U8 string and publishes via AtomicPublisher
   */
  public publishPlaylist(): void {
    const lines: string[] = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      `#EXT-X-TARGETDURATION:${STAGING_CONFIG.targetDurationSec}`,
      `#EXT-X-MEDIA-SEQUENCE:${this.hlsMediaSequence}`,
    ];

    if (this.discontinuitySequence > 0) {
      lines.push(`#EXT-X-DISCONTINUITY-SEQUENCE:${this.discontinuitySequence}`);
    }

    for (let i = 0; i < this.activeWindow.length; i++) {
      const seg = this.activeWindow[i];
      // Only emit #EXT-X-DISCONTINUITY inside window if seg is marked discontinuous
      if (seg.isDiscontinuity) {
        lines.push('#EXT-X-DISCONTINUITY');
      }
      lines.push(`#EXTINF:${seg.durationSec.toFixed(6)},`);
      lines.push(seg.filename);
    }

    const m3u8Content = lines.join('\n') + '\n';
    this.publisher.publishTextFile('playlist.m3u8', m3u8Content);
  }

  /**
   * Purges segments from disk that exceed on-disk retention buffer (30 segments)
   * GUARANTEE: Never unlinks any segment currently referenced in activeWindow!
   */
  public purgeStaleSegments(): void {
    const activeFilenames = new Set(this.activeWindow.map(s => s.filename));

    while (this.retainedSegments.length > STAGING_CONFIG.diskRetentionSegments) {
      const candidate = this.retainedSegments[0];
      // Safety check: protect active window segments from premature deletion
      if (candidate && activeFilenames.has(candidate.filename)) {
        // Candidate is still active in the sliding window; do not delete!
        break;
      }

      const staleSegment = this.retainedSegments.shift();
      if (staleSegment) {
        this.publisher.safeUnlink(staleSegment.filename);
      }
    }
  }

  /**
   * Warm Crash / Supervisor Restart Recovery:
   * Reconstitutes active playlist window and on-disk retention buffer from existing disk state.
   * Eliminates sequence jumping, media sequence decreases, or false discontinuities.
   */
  public recoverFromDiskState(mediaDir: string): boolean {
    const playlistPath = path.join(mediaDir, 'playlist.m3u8');
    if (!fs.existsSync(playlistPath)) {
      return false;
    }

    try {
      const content = fs.readFileSync(playlistPath, 'utf8');
      if (!content.includes('#EXTM3U')) {
        console.warn('[StagingSegmenter] Existing playlist is missing #EXTM3U header.');
        return false;
      }

      const seqMatch = content.match(/#EXT-X-MEDIA-SEQUENCE:(\d+)/);
      const discSeqMatch = content.match(/#EXT-X-DISCONTINUITY-SEQUENCE:(\d+)/);

      if (seqMatch) {
        this.hlsMediaSequence = parseInt(seqMatch[1], 10);
      }
      if (discSeqMatch) {
        this.discontinuitySequence = parseInt(discSeqMatch[1], 10);
      }

      // Reconstitute active window from playlist entries
      const segmentMatches = [...content.matchAll(/#EXTINF:([\d\.]+),\n(segment_\d+\.ts)/g)];
      this.activeWindow = [];

      for (const match of segmentMatches) {
        const dur = parseFloat(match[1]);
        const fname = match[2];
        const seq = parseInt(fname.replace('segment_', '').replace('.ts', ''), 10);
        const segPath = path.join(mediaDir, fname);
        const size = fs.existsSync(segPath) ? fs.statSync(segPath).size : 715000;

        this.activeWindow.push({
          sequenceNumber: seq,
          filename: fname,
          durationSec: dur,
          ptsStart: (seq - this.hlsMediaSequence) * STAGING_CONFIG.segmentDurationTicks,
          ptsEnd: (seq - this.hlsMediaSequence + 1) * STAGING_CONFIG.segmentDurationTicks,
          audioPackets: STAGING_CONFIG.audioPacketCadence[this.activeWindow.length % 4],
          audioSamples: STAGING_CONFIG.audioPacketCadence[this.activeWindow.length % 4] * 1024,
          isDiscontinuity: false,
          createdAt: Date.now(),
          fileSizeBytes: size,
          sourceType: 'primary',
        });
      }

      // Scan all disk segments for retention list
      const files = fs.readdirSync(mediaDir);
      const tsFiles = files.filter(f => f.startsWith('segment_') && f.endsWith('.ts'));
      tsFiles.sort((a, b) => {
        const seqA = parseInt(a.replace('segment_', '').replace('.ts', ''), 10);
        const seqB = parseInt(b.replace('segment_', '').replace('.ts', ''), 10);
        return seqA - seqB;
      });

      this.retainedSegments = tsFiles.map(fname => {
        const seq = parseInt(fname.replace('segment_', '').replace('.ts', ''), 10);
        const segPath = path.join(mediaDir, fname);
        const size = fs.existsSync(segPath) ? fs.statSync(segPath).size : 715000;
        return {
          sequenceNumber: seq,
          filename: fname,
          durationSec: STAGING_CONFIG.segmentDurationSec,
          ptsStart: seq * STAGING_CONFIG.segmentDurationTicks,
          ptsEnd: (seq + 1) * STAGING_CONFIG.segmentDurationTicks,
          audioPackets: STAGING_CONFIG.audioPacketCadence[seq % 4],
          audioSamples: STAGING_CONFIG.audioPacketCadence[seq % 4] * 1024,
          isDiscontinuity: false,
          createdAt: Date.now(),
          fileSizeBytes: size,
          sourceType: 'primary',
        };
      });

      this.aacCycleIndex = this.retainedSegments.length % 4;
      if (this.activeWindow.length > 0) {
        this.lastPublishedSegment = this.activeWindow[this.activeWindow.length - 1];
      }

      console.log(`[StagingSegmenter] Successfully recovered warm state from disk. Media Sequence: ${this.hlsMediaSequence}, Window: ${this.activeWindow.length}, Retained on disk: ${this.retainedSegments.length}`);
      return true;
    } catch (err) {
      console.warn('[StagingSegmenter] Failed to parse existing disk state, falling back:', err);
      return false;
    }
  }

  /**
   * Cold Reboot Recovery:
   * Used strictly when persistent storage has been wiped or is unrecoverable.
   * Increments discontinuity sequence by 1 to signal timeline restart to downstream HLS clients.
   */
  public recoverColdReboot(newGenesisSequence: number = 2001): void {
    this.activeWindow = [];
    this.retainedSegments = [];
    this.hlsMediaSequence = newGenesisSequence;
    this.discontinuitySequence += 1;
    this.mediaTimestampEpoch = 0;
    this.lastPublishedSegment = null;
    this.aacCycleIndex = 0;
  }
}
