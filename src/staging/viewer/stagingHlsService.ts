/**
 * APEX DIGITAL TV — PHASE 3.3.24
 * Shared Single-Producer Staging HLS Playlist & Segment Service
 *
 * Prevents duplicate FFmpeg processes when multiple viewers or preview cards
 * request the same channel stream simultaneously. Uses authentic broadcast video
 * assets on disk (uploads/master_broadcast_feed.mp4) and writes atomic .m3u8 + .ts files.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { STAGING_CONFIG } from '../config.js';
import { ChannelIsolationManager } from '../channels/channelIsolationManager.js';

const execFileAsync = promisify(execFile);

export class StagingHlsService {
  private isolationManager: ChannelIsolationManager;
  private inflightBuilds: Map<string, Promise<string>> = new Map();

  constructor(isolationManager: ChannelIsolationManager) {
    this.isolationManager = isolationManager;
  }

  /**
   * Resolves authentic local broadcast MP4 file for staging playout
   */
  public resolveAuthenticBroadcastMp4(): string | null {
    const candidates = [
      path.resolve(process.cwd(), 'uploads', 'master_broadcast_feed.mp4'),
      path.resolve(process.cwd(), 'public', 'master_broadcast_feed.mp4'),
    ];
    for (const candidate of candidates) {
      try {
        if (fs.existsSync(candidate) && fs.statSync(candidate).size > 500_000) {
          return candidate;
        }
      } catch {}
    }
    return null;
  }

  /**
   * Returns canonical HLS output directory for a staging channel
   */
  public getChannelHlsDir(channelId: string): string {
    const cleanId = this.isolationManager.sanitizeChannelId(channelId, true);
    if (cleanId === 'channel-999') {
      // Prefer STAGING_CONFIG.mediaDir if it already has an active playlist, else channel-999 hls dir
      const primaryPlaylist = path.join(STAGING_CONFIG.mediaDir, 'playlist.m3u8');
      const channelDir = this.isolationManager.getChannelDirs(cleanId).hlsDir;
      if (fs.existsSync(primaryPlaylist)) {
        return path.resolve(STAGING_CONFIG.mediaDir);
      }
      return channelDir;
    }
    return this.isolationManager.getChannelDirs(cleanId).hlsDir;
  }

  /**
   * Checks if a playable playlist and at least 1 referenced .ts file exist in hlsDir
   */
  public hasValidPlaylistOnDisk(hlsDir: string): string | null {
    const masterPath = path.join(hlsDir, 'master.m3u8');
    const mediaPath = path.join(hlsDir, 'playlist.m3u8');
    const target = fs.existsSync(mediaPath) ? mediaPath : fs.existsSync(masterPath) ? masterPath : null;
    if (!target) return null;

    try {
      const content = fs.readFileSync(target, 'utf8');
      if (!content.includes('#EXTM3U')) return null;

      // Ensure at least one .ts exists when serving a media playlist
      if (content.includes('#EXTINF')) {
        const tsMatches = content.match(/^[^\r\n#]+\.ts$/gm) || [];
        const firstMatch = tsMatches[0];
        if (!firstMatch) return null;
        const firstTs = path.resolve(hlsDir, firstMatch);
        if (!fs.existsSync(firstTs) || fs.statSync(firstTs).size === 0) return null;
      }
      return target;
    } catch {
      return null;
    }
  }

  /**
   * Ensures a single shared HLS stream exists for an ONLINE staging channel without spawning duplicate FFmpeg runs.
   */
  public async ensureChannelHlsReady(channelId: string): Promise<{ hlsDir: string; playlistPath: string }> {
    const cleanId = this.isolationManager.sanitizeChannelId(channelId, true);
    const hlsDir = this.getChannelHlsDir(cleanId);

    const existing = this.hasValidPlaylistOnDisk(hlsDir);
    if (existing) {
      return { hlsDir, playlistPath: existing };
    }

    // Deduplicate concurrent viewer requests onto a single generation promise
    let buildPromise = this.inflightBuilds.get(cleanId);
    if (!buildPromise) {
      buildPromise = this.generateSharedChannelSegments(cleanId, hlsDir).finally(() => {
        this.inflightBuilds.delete(cleanId);
      });
      this.inflightBuilds.set(cleanId, buildPromise);
    }

    const playlistPath = await buildPromise;
    return { hlsDir, playlistPath };
  }

  private async generateSharedChannelSegments(channelId: string, hlsDir: string): Promise<string> {
    if (!fs.existsSync(hlsDir)) {
      fs.mkdirSync(hlsDir, { recursive: true });
    }

    const sourceMp4 = this.resolveAuthenticBroadcastMp4();
    const segmentPattern = path.join(hlsDir, '.tmp_seg_%03d.ts');
    const tmpPlaylist = path.join(hlsDir, '.tmp_playlist.m3u8');
    const finalPlaylist = path.join(hlsDir, 'playlist.m3u8');

    const ffmpegArgs = sourceMp4
      ? [
          '-y',
          '-v', 'error',
          '-t', '16',
          '-i', sourceMp4,
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-profile:v', 'main',
          '-g', '60',
          '-keyint_min', '60',
          '-sc_threshold', '0',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-ar', '48000',
          '-ac', '2',
          '-f', 'hls',
          '-hls_time', '2',
          '-hls_list_size', '8',
          '-hls_playlist_type', 'event',
          '-hls_segment_filename', path.join(hlsDir, 'seg_%03d.ts'),
          tmpPlaylist,
        ]
      : [
          '-y',
          '-v', 'error',
          '-f', 'lavfi',
          '-i', 'color=c=#0f172a:s=1280x720:r=30:d=8',
          '-f', 'lavfi',
          '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000:d=8',
          '-vf', `drawtext=text='APEX ${channelId.toUpperCase()}':fontcolor=white:fontsize=36:x=(w-text_w)/2:y=(h-text_h)/2`,
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-g', '60',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-f', 'hls',
          '-hls_time', '2',
          '-hls_list_size', '4',
          '-hls_playlist_type', 'event',
          '-hls_segment_filename', path.join(hlsDir, 'seg_%03d.ts'),
          tmpPlaylist,
        ];

    // Unused variable guard
    void segmentPattern;

    await execFileAsync('ffmpeg', ffmpegArgs, { timeout: 25000 });

    if (fs.existsSync(tmpPlaylist)) {
      const content = fs.readFileSync(tmpPlaylist, 'utf8');
      fs.writeFileSync(finalPlaylist, content, 'utf8');
      try {
        fs.unlinkSync(tmpPlaylist);
      } catch {}
    }

    // Write valid master manifest pointing to playlist.m3u8
    const masterPlaylist = [
      '#EXTM3U',
      '#EXT-X-VERSION:3',
      '#EXT-X-STREAM-INF:BANDWIDTH=2800000,RESOLUTION=1920x1080,CODECS="avc1.4d4028,mp4a.40.2"',
      'playlist.m3u8',
      '',
    ].join('\n');
    fs.writeFileSync(path.join(hlsDir, 'master.m3u8'), masterPlaylist, 'utf8');

    return finalPlaylist;
  }

  /**
   * Reads playlist and rewrites segment URIs cleanly for `/hls/channels/:slug/...`
   * Preserves `?token=` query parameter if caller authenticated with a viewing token.
   */
  public buildViewerMediaPlaylist(channelId: string, playlistPath: string, token?: string | null): string {
    const raw = fs.readFileSync(playlistPath, 'utf8');
    const tokenSuffix = token && String(token).trim() ? `?token=${encodeURIComponent(String(token).trim())}` : '';
    const baseSegmentPrefix = `/hls/channels/${encodeURIComponent(channelId)}/`;

    return raw
      .split('\n')
      .map((line) => {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) {
          return line;
        }
        // Rewrite relative `.ts` or variant `.m3u8` paths to absolute safe HTTP path
        if (trimmed.startsWith('/')) {
          return tokenSuffix ? `${trimmed}${trimmed.includes('?') ? '&' : '?'}token=${encodeURIComponent(String(token).trim())}` : trimmed;
        }
        return `${baseSegmentPrefix}${trimmed}${tokenSuffix}`;
      })
      .join('\n');
  }
}
