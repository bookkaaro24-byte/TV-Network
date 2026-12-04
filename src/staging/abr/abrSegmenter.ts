/**
 * APEX DIGITAL TV - PHASE 3.3.18
 * Multi-Variant ABR Segmenter & Master Playlist Engine
 * Target: Channel 999 - Apex Staging Pilot HD
 */

import fs from 'fs';
import path from 'path';
import { AtomicPublisher } from '../atomicPublisher';
import { STAGING_CONFIG } from '../config';
import { ABR_PROFILES, ORDERED_ABR_VARIANT_IDS, AbrProfile } from './abrProfiles';
import { SegmentMetadata, StagingFiveVariableState } from '../types';

export interface AbrVariantState {
  profile: AbrProfile;
  activeWindow: SegmentMetadata[];
  retainedSegments: string[];
  isHealthy: boolean;
}

export class AbrSegmenter {
  private publisher: AtomicPublisher;
  private mediaDir: string;
  private hlsMediaSequence: number = 4001;
  private discontinuitySequence: number = 1;
  private variantStates: Map<string, AbrVariantState> = new Map();
  private aacCycleIndex: number = 0;

  constructor(publisher: AtomicPublisher, mediaDir: string = STAGING_CONFIG.mediaDir, initialSequence: number = 4001) {
    this.publisher = publisher;
    this.mediaDir = mediaDir;
    this.hlsMediaSequence = initialSequence;

    // Initialize all 4 ABR variants
    for (const variantId of ORDERED_ABR_VARIANT_IDS) {
      const profile = ABR_PROFILES[variantId];
      const variantDir = path.join(this.mediaDir, variantId);
      if (!fs.existsSync(variantDir)) {
        fs.mkdirSync(variantDir, { recursive: true });
      }

      this.variantStates.set(variantId, {
        profile,
        activeWindow: [],
        retainedSegments: [],
        isHealthy: true,
      });
    }
  }

  public getMediaSequence(): number {
    return this.hlsMediaSequence;
  }

  public getAacCycleIndex(): number {
    return this.aacCycleIndex;
  }

  public getVariantState(variantId: string): AbrVariantState | undefined {
    return this.variantStates.get(variantId);
  }

  public setVariantHealth(variantId: string, isHealthy: boolean): void {
    const vState = this.variantStates.get(variantId);
    if (vState) {
      vState.isHealthy = isHealthy;
      this.publishMasterPlaylist();
    }
  }

  /**
   * Commits a new multi-rendition segment set across all variants
   */
  public commitMultiVariantSegments(
    segmentsByVariant: Record<string, SegmentMetadata>,
    forceDiscontinuity: boolean = false
  ): void {
    if (forceDiscontinuity) {
      this.discontinuitySequence += 1;
    }

    this.aacCycleIndex = (this.aacCycleIndex + 1) % STAGING_CONFIG.audioPacketCadence.length;

    // Update each variant's window and retention
    for (const variantId of ORDERED_ABR_VARIANT_IDS) {
      const vState = this.variantStates.get(variantId);
      const segMeta = segmentsByVariant[variantId];
      if (!vState || !segMeta) continue;

      vState.activeWindow.push(segMeta);
      vState.retainedSegments.push(segMeta.filename);

      // Slide 9-segment active window
      if (vState.activeWindow.length > STAGING_CONFIG.slidingWindowSegments) {
        vState.activeWindow.shift();
      }

      // Purge beyond retention limit (30 segments)
      while (vState.retainedSegments.length > STAGING_CONFIG.diskRetentionSegments) {
        const oldestSegment = vState.retainedSegments.shift();
        if (oldestSegment) {
          const isCurrentlyActive = vState.activeWindow.some(s => s.filename === oldestSegment);
          if (!isCurrentlyActive) {
            const diskPath = path.join(this.mediaDir, variantId, oldestSegment);
            if (fs.existsSync(diskPath)) {
              try {
                fs.unlinkSync(diskPath);
              } catch {}
            }
          }
        }
      }

      // Publish variant media playlist (index.m3u8) atomically
      this.publishVariantPlaylist(variantId, vState);
    }

    // Advance media sequence once window fills
    const primaryState = this.variantStates.get('720p') || this.variantStates.get('360p');
    if (primaryState && primaryState.retainedSegments.length > STAGING_CONFIG.slidingWindowSegments) {
      this.hlsMediaSequence += 1;
    }

    // Atomically publish updated master playlist
    this.publishMasterPlaylist();

    // Publish legacy root playlist.m3u8 aliasing the master or 720p variant
    this.publishLegacyRootPlaylist();
  }

  /**
   * Generates and atomically publishes <variant>/index.m3u8
   */
  public publishVariantPlaylist(variantId: string, vState: AbrVariantState): void {
    const lines: string[] = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      `#EXT-X-TARGETDURATION:${STAGING_CONFIG.targetDurationSec}`,
      `#EXT-X-MEDIA-SEQUENCE:${this.hlsMediaSequence}`,
      `#EXT-X-DISCONTINUITY-SEQUENCE:${this.discontinuitySequence}`,
    ];

    for (const seg of vState.activeWindow) {
      if (seg.isDiscontinuity) {
        lines.push('#EXT-X-DISCONTINUITY');
      }
      lines.push(`#EXTINF:${seg.durationSec.toFixed(6)},`);
      lines.push(seg.filename);
    }

    const playlistContent = lines.join('\n') + '\n';
    const variantRelPath = path.join(variantId, 'index.m3u8');
    this.publisher.publishTextFile(variantRelPath, playlistContent);
  }

  /**
   * Generates and atomically publishes master.m3u8 advertising only healthy variants (ABR-13)
   */
  public publishMasterPlaylist(): string {
    const lines: string[] = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-INDEPENDENT-SEGMENTS',
    ];

    for (const variantId of ORDERED_ABR_VARIANT_IDS) {
      const vState = this.variantStates.get(variantId);
      if (!vState || !vState.isHealthy) continue; // Failed/unhealthy variants omitted

      const prof = vState.profile;
      lines.push(
        `#EXT-X-STREAM-INF:BANDWIDTH=${prof.totalBandwidthBps},AVERAGE-BANDWIDTH=${prof.averageBandwidthBps},RESOLUTION=${prof.width}x${prof.height},FRAME-RATE=${prof.fps.toFixed(3)},CODECS="${prof.hlsCodecs}"`
      );
      lines.push(`${variantId}/index.m3u8`);
    }

    const masterContent = lines.join('\n') + '\n';
    this.publisher.publishTextFile('master.m3u8', masterContent);
    return masterContent;
  }

  /**
   * Generates legacy root playlist.m3u8 to guarantee 100% backward compatibility
   */
  private publishLegacyRootPlaylist(): void {
    // Generate root playlist.m3u8 identical to 720p or master so legacy tests (T-08, etc.) pass seamlessly
    const refState = this.variantStates.get('720p') || this.variantStates.get('360p');
    if (!refState) return;

    const lines: string[] = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      `#EXT-X-TARGETDURATION:${STAGING_CONFIG.targetDurationSec}`,
      `#EXT-X-MEDIA-SEQUENCE:${this.hlsMediaSequence}`,
      `#EXT-X-DISCONTINUITY-SEQUENCE:${this.discontinuitySequence}`,
    ];

    for (const seg of refState.activeWindow) {
      if (seg.isDiscontinuity) {
        lines.push('#EXT-X-DISCONTINUITY');
      }
      lines.push(`#EXTINF:${seg.durationSec.toFixed(6)},`);
      lines.push(seg.filename);
    }

    const playlistContent = lines.join('\n') + '\n';
    this.publisher.publishTextFile('playlist.m3u8', playlistContent);
  }

  /**
   * Reconstitutes state from existing warm files on disk
   */
  public recoverFromDiskState(): void {
    for (const variantId of ORDERED_ABR_VARIANT_IDS) {
      const vDir = path.join(this.mediaDir, variantId);
      if (!fs.existsSync(vDir)) continue;

      const vState = this.variantStates.get(variantId);
      if (!vState) continue;

      const files = fs.readdirSync(vDir)
        .filter(f => f.startsWith('segment_') && f.endsWith('.ts'))
        .sort((a, b) => {
          const numA = parseInt(a.replace(/[^0-9]/g, ''), 10) || 0;
          const numB = parseInt(b.replace(/[^0-9]/g, ''), 10) || 0;
          return numA - numB;
        });

      vState.retainedSegments = [...files];

      // Reconstitute active window from the newest 9 segments
      const windowFiles = files.slice(-STAGING_CONFIG.slidingWindowSegments);
      vState.activeWindow = windowFiles.map(fn => {
        const seq = parseInt(fn.replace(/[^0-9]/g, ''), 10) || 4001;
        return {
          sequenceNumber: seq,
          filename: fn,
          durationSec: STAGING_CONFIG.segmentDurationSec,
          ptsStart: (seq * STAGING_CONFIG.segmentDurationTicks) % 8589934592,
          ptsEnd: ((seq + 1) * STAGING_CONFIG.segmentDurationTicks) % 8589934592,
          audioPackets: 94,
          audioSamples: 96256,
          isDiscontinuity: false,
          createdAt: Date.now(),
          fileSizeBytes: 200000,
          sourceType: 'primary',
        };
      });

      if (vState.activeWindow.length > 0) {
        this.publishVariantPlaylist(variantId, vState);
      }
    }

    this.publishMasterPlaylist();
    this.publishLegacyRootPlaylist();
  }
}
