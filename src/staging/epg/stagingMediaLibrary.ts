/**
 * APEX DIGITAL TV — Phase 3.3.20: Staging Media Library Scanner & Validator
 * Discovers and validates real media assets in uploads/ and public/ without arbitrary file access.
 * Strict Path Traversal and Command Injection Protection.
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { MediaLibraryItem } from './epgTypes.js';

export const SUPPORTED_EXTENSIONS = new Set(['.mp4', '.mov', '.mkv', '.ts', '.m3u8', '.webm']);
const SAFE_ROOTS = ['uploads', 'public'];

export class StagingMediaLibrary {
  private baseDir: string;

  constructor(baseDir: string = process.cwd()) {
    this.baseDir = path.resolve(baseDir);
  }

  /**
   * Sanitizes relative path and ensures it remains confined strictly within safe project directories.
   */
  public sanitizePath(inputPath: string): string | null {
    if (!inputPath || typeof inputPath !== 'string') return null;

    // Check for traversal sequences
    if (inputPath.includes('..') || inputPath.includes('%2e%2e') || inputPath.includes('%2E%2E')) {
      return null;
    }

    // Strip leading slashes to prevent absolute breakout
    const normalized = path.normalize(inputPath).replace(/^(\/|\\)+/, '');

    // Must start with one of the allowed safe roots
    const isSafe = SAFE_ROOTS.some(root => normalized === root || normalized.startsWith(`${root}/`) || normalized.startsWith(`${root}\\`));
    if (!isSafe) {
      return null;
    }

    const fullPath = path.resolve(this.baseDir, normalized);
    if (!fullPath.startsWith(this.baseDir)) {
      return null;
    }

    return fullPath;
  }

  private probeCache: Map<string, { durationSec: number | null; resolution: string | null; codec: string | null }> = new Map();

  /**
   * Probes media metadata safely via ffprobe without shell execution.
   */
  public probeMedia(fullPath: string): { durationSec: number | null; resolution: string | null; codec: string | null } {
    if (this.probeCache.has(fullPath)) {
      return this.probeCache.get(fullPath)!;
    }

    try {
      const output = execFileSync('ffprobe', [
        '-v', 'error',
        '-select_streams', 'v:0',
        '-show_entries', 'stream=codec_name,width,height:format=duration',
        '-of', 'default=noprint_wrappers=1:nokey=1',
        fullPath
      ], { encoding: 'utf8', timeout: 1000 }).trim().split('\n');

      const codec = output[0] || null;
      const width = output[1] || null;
      const height = output[2] || null;
      const durationStr = output[3] || null;

      const resolution = (width && height) ? `${width}x${height}` : null;
      const durationSec = durationStr ? Math.round(Number.parseFloat(durationStr)) : null;

      const res = { durationSec, resolution, codec };
      this.probeCache.set(fullPath, res);
      return res;
    } catch {
      // Fallback gracefully without fabricating data
      const res = { durationSec: null, resolution: null, codec: null };
      this.probeCache.set(fullPath, res);
      return res;
    }
  }

  /**
   * Lists all eligible media files in safe directories.
   */
  public listMediaItems(): MediaLibraryItem[] {
    const items: MediaLibraryItem[] = [];

    for (const root of SAFE_ROOTS) {
      const rootPath = path.join(this.baseDir, root);
      if (!fs.existsSync(rootPath)) continue;

      this.scanDirectoryRecursive(rootPath, root, items);
    }

    return items;
  }

  private scanDirectoryRecursive(dirPath: string, rootPrefix: string, items: MediaLibraryItem[]): void {
    let entries: fs.Dirent[] = [];
    try {
      entries = fs.readdirSync(dirPath, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      const relativePath = path.relative(this.baseDir, fullPath).replace(/\\/g, '/');

      if (entry.isDirectory()) {
        // Skip hidden and temp directories
        if (!entry.name.startsWith('.') && entry.name !== 'node_modules' && entry.name !== 'chunks') {
          this.scanDirectoryRecursive(fullPath, rootPrefix, items);
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (SUPPORTED_EXTENSIONS.has(ext)) {
          let stat: fs.Stats;
          try {
            stat = fs.statSync(fullPath);
          } catch {
            continue;
          }

          // Search for matching thumbnail in uploads/thumbnails if available
          const thumbName = `thumb-${path.parse(entry.name).name}.jpg`;
          const thumbPath = path.join(this.baseDir, 'uploads', 'thumbnails', thumbName);
          const hasThumb = fs.existsSync(thumbPath);

          const probed = this.probeMedia(fullPath);

          items.push({
            id: `MEDIA-${items.length + 1}`,
            filename: entry.name,
            relativePath,
            title: entry.name.replace(/[-_]/g, ' ').replace(/\.[^/.]+$/, ''),
            mediaType: ext === '.m3u8' ? 'application/x-mpegURL' : `video/${ext.replace('.', '')}`,
            durationSec: probed.durationSec,
            resolution: probed.resolution,
            codec: probed.codec,
            fileSizeBytes: stat.size,
            isAvailable: true,
            thumbnailUrl: hasThumb ? `/uploads/thumbnails/${thumbName}` : null,
            validationStatus: 'VALID'
          });
        }
      }
    }
  }

  /**
   * Validates a media reference for scheduling.
   */
  public validateMediaRef(mediaRef: string): { isValid: boolean; status: 'VALID' | 'MISSING' | 'UNSUPPORTED' | 'INVALID_PATH'; error?: string } {
    if (!mediaRef || typeof mediaRef !== 'string') {
      return { isValid: false, status: 'MISSING', error: 'Media reference cannot be empty' };
    }

    // Support simulated live streams or mock feeds
    if (mediaRef.startsWith('rtmp://') || mediaRef.startsWith('mock://') || mediaRef.startsWith('https://') || mediaRef.startsWith('http://')) {
      return { isValid: true, status: 'VALID' };
    }

    const fullPath = this.sanitizePath(mediaRef);
    if (!fullPath) {
      return { isValid: false, status: 'INVALID_PATH', error: 'Forbidden: Path traversal or invalid root directory' };
    }

    if (!fs.existsSync(fullPath)) {
      return { isValid: false, status: 'MISSING', error: `Media asset not found on disk: ${mediaRef}` };
    }

    const ext = path.extname(fullPath).toLowerCase();
    if (!SUPPORTED_EXTENSIONS.has(ext)) {
      return { isValid: false, status: 'UNSUPPORTED', error: `Unsupported media format '${ext}'. Allowed: mp4, mov, mkv, ts, m3u8` };
    }

    return { isValid: true, status: 'VALID' };
  }
}
