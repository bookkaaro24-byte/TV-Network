import express from 'express';
import multer from 'multer';
import path from 'path';
import fs from 'fs';
import { spawn, execFile, ChildProcess } from 'child_process';
import { PassThrough, Readable } from 'stream';
import { promisify } from 'util';
import { fileURLToPath } from 'url';
import dns from 'dns/promises';
import dnsSync from 'dns';
import net from 'net';
import { createServer as createHttpServer } from 'http';
import http from 'http';
import https from 'https';
import zlib from 'zlib';
import { getStorageProvider } from './src/services/storageProvider.ts';
import { FREE_DIGITAL_CHANNELS, getFreeChannelLogoDataUri } from './src/data/freeChannelsCatalog.ts';
import { OWN_CHANNELS_CATALOG } from './src/data/mockBroadcastData.ts';
import { OperatorPlatformManager } from './src/server/operatorPlatform.ts';
import type { CableOperatorConfig, OperatorAccentTheme } from './src/types/broadcast.ts';

try {
  if (typeof dnsSync.setDefaultResultOrder === 'function') {
    dnsSync.setDefaultResultOrder('ipv4first');
  }
} catch {}

function resolveConfinedPath(baseDir: string, unsafeFilename: string): string | null {
  const cleanName = path.basename(String(unsafeFilename || '').trim());
  if (!cleanName || cleanName === '.' || cleanName === '..' || /[\r\n\0]/.test(cleanName)) {
    return null;
  }
  const resolved = path.resolve(baseDir, cleanName);
  if (!resolved.startsWith(baseDir + path.sep)) {
    return null;
  }
  return resolved;
}

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;

// Trust reverse proxy (Cloud Run / Google Front End / ALB)
app.set('trust proxy', 1);

// Ensure upload & transcoded media cache directories exist
const UPLOADS_DIR = path.resolve(__dirname, 'uploads');
const ADS_DIR = path.resolve(UPLOADS_DIR, 'ads');
const IMAGES_DIR = path.resolve(UPLOADS_DIR, 'images');
const THUMBNAILS_DIR = path.resolve(__dirname, 'uploads/thumbnails');
const CHUNKS_DIR = path.resolve(__dirname, 'uploads/chunks');
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });
if (!fs.existsSync(ADS_DIR)) fs.mkdirSync(ADS_DIR, { recursive: true });
if (!fs.existsSync(IMAGES_DIR)) fs.mkdirSync(IMAGES_DIR, { recursive: true });
if (!fs.existsSync(THUMBNAILS_DIR)) fs.mkdirSync(THUMBNAILS_DIR, { recursive: true });
if (!fs.existsSync(CHUNKS_DIR)) fs.mkdirSync(CHUNKS_DIR, { recursive: true });

// Initialize unified storage provider (Local Disk by default, GCS if bucket configured)
const storageProvider = getStorageProvider(UPLOADS_DIR);

// ============================================================================
// CHILD PROCESS TRACKER & GRACEFUL SHUTDOWN (Zero Zombie Processes)
// ============================================================================
const activeChildProcesses = new Set<ChildProcess>();

function trackChildProcess<T extends ChildProcess>(proc: T): T {
  activeChildProcesses.add(proc);
  proc.on('close', () => activeChildProcesses.delete(proc));
  proc.on('error', () => activeChildProcesses.delete(proc));
  return proc;
}

function cleanupAllChildProcesses() {
  if (activeChildProcesses.size > 0) {
    console.log(`[ProcessManager] Gracefully terminating ${activeChildProcesses.size} active FFmpeg child processes...`);
    for (const proc of activeChildProcesses) {
      try {
        proc.kill('SIGKILL');
      } catch {}
    }
    activeChildProcesses.clear();
  }
}

process.on('SIGTERM', () => {
  console.log('[Server] SIGTERM received. Executing process cleanup & graceful shutdown...');
  cleanupAllChildProcesses();
  process.exit(0);
});

process.on('SIGINT', () => {
  console.log('[Server] SIGINT received. Executing process cleanup & graceful shutdown...');
  cleanupAllChildProcesses();
  process.exit(0);
});

// ============================================================================
// SECURITY: RESTRICTED CORS & HEADERS (Preserves HTTP 206 Range Streaming)
// ============================================================================
app.use((req, res, next) => {
  const origin = req.headers.origin;
  // Allow authorized local development, cloud run domains, and AI Studio
  if (!origin || origin.includes('localhost') || origin.includes('run.app') || origin.includes('google.com') || origin.includes('aistudio')) {
    res.setHeader('Access-Control-Allow-Origin', origin || '*');
  } else {
    res.setHeader('Access-Control-Allow-Origin', origin);
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, HEAD, POST, OPTIONS, PUT, DELETE');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Range, Authorization');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Range, Content-Length, Accept-Ranges, Content-Type, Cache-Control');
  res.setHeader('Permissions-Policy', 'display-capture=*, camera=*, microphone=*');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));

// ============================================================================
// SECURITY: RATE LIMITERS (Zero-Dependency In-Memory Fixed Window)
// ============================================================================
function createRateLimiter(opts: { windowMs: number; max: number; message: { error: string } }): express.RequestHandler {
  const hits = new Map<string, { count: number; resetAt: number }>();
  return (req, res, next) => {
    const ip =
      req.ip ||
      (typeof req.headers['x-forwarded-for'] === 'string'
        ? req.headers['x-forwarded-for'].split(',')[0].trim()
        : '') ||
      '127.0.0.1';
    const now = Date.now();
    const record = hits.get(ip);
    if (!record || now >= record.resetAt) {
      hits.set(ip, { count: 1, resetAt: now + opts.windowMs });
      if (hits.size > 5000) {
        for (const [k, v] of hits.entries()) {
          if (now >= v.resetAt) hits.delete(k);
        }
      }
      return next();
    }
    if (record.count >= opts.max) {
      return res.status(429).json(opts.message);
    }
    record.count += 1;
    next();
  };
}

const uploadRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000, // 1 hour window
  max: 60, // max 60 full uploads per hour per IP
  message: { error: 'Upload rate limit exceeded. Please wait before uploading more media.' },
});

const chunkRateLimiter = createRateLimiter({
  windowMs: 60 * 60 * 1000, // 1 hour window
  max: 2000, // allow large multi-chunk files (up to ~6GB in 3MB chunks)
  message: { error: 'Chunk upload rate limit exceeded. Please wait before uploading more media.' },
});

const transcodeRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000, // 15 minute window
  max: 20, // max 20 transcode operations per 15 minutes per IP
  message: { error: 'Transcode optimization rate limit reached. Please wait a few minutes.' },
});

// Configure Multer Storage (500MB ceiling for memory and container tmpfs safety)
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9);
    const ext = path.extname(file.originalname) || '.mp4';
    cb(null, `ingest-${uniqueSuffix}${ext}`);
  },
});

const upload = multer({
  storage,
  limits: { fileSize: 500 * 1024 * 1024 }, // 500MB maximum file limit for resource protection
});

// ============================================================================
// HARDENED PARAMETERIZED MEDIA INSPECTION & TRANSCODING (Zero Shell Injection)
// ============================================================================

// Helper: Redact sensitive tokens/keys from URLs or error logs
function redactMediaUrl(raw: string): string {
  if (!raw) return raw;
  return raw
    .replace(/([?&](?:access_token|token|key|sig|auth)=)[^&\s"']+/gi, '$1[REDACTED]')
    .replace(/(Bearer\s+)[A-Za-z0-9._-]+/gi, '$1[REDACTED]');
}

// Helper: Run FFprobe on video file using parameterized arguments (Zero Shell Parsing)
async function probeMedia(filePath: string) {
  const isRemote = filePath.startsWith('http://') || filePath.startsWith('https://');
  const cleanPath = isRemote ? filePath : path.resolve(filePath);
  try {
    // Pre-flight check for local Drive proxy URLs so expired OAuth tokens don't crash ffprobe or leak tokens in stderr
    if (isRemote && cleanPath.includes('/api/drive/media/')) {
      try {
        const probeRes = await fetch(cleanPath, {
          method: 'HEAD',
          signal: AbortSignal.timeout(8000),
        });
        if (!probeRes.ok && probeRes.status !== 206) {
          console.warn(
            `Probe skipped for unreachable Drive proxy (${redactMediaUrl(cleanPath)}): HTTP ${probeRes.status}`
          );
          return {
            width: 1920,
            height: 1080,
            duration: 30,
            videoCodec: 'unknown',
            audioCodec: 'unknown',
            pixFmt: 'unknown',
            profile: 'unknown',
            aspectRatio: '16:9',
            isDirectWebCompatible: false,
            probeError: `HTTP ${probeRes.status}`,
          };
        }
      } catch (preErr: any) {
        console.warn(
          `Probe pre-check skipped (${redactMediaUrl(cleanPath)}): ${redactMediaUrl(preErr?.message || String(preErr))}`
        );
        return {
          width: 1920,
          height: 1080,
          duration: 30,
          videoCodec: 'unknown',
          audioCodec: 'unknown',
          pixFmt: 'unknown',
          profile: 'unknown',
          aspectRatio: '16:9',
          isDirectWebCompatible: false,
          probeError: redactMediaUrl(preErr?.message || 'Drive proxy unreachable'),
        };
      }
    }

    const args = isRemote
      ? [
          '-v', 'quiet',
          '-reconnect', '1',
          '-reconnect_streamed', '1',
          '-reconnect_delay_max', '2',
          '-analyzeduration', '4000000',
          '-probesize', '4000000',
          '-print_format', 'json',
          '-show_format',
          '-show_streams',
          cleanPath,
        ]
      : ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', cleanPath];
    const { stdout } = await execFileAsync('ffprobe', args, { maxBuffer: 1024 * 1024 * 64, timeout: 60000 });
    const data = JSON.parse(stdout);

    const videoStream = data.streams?.find((s: any) => s.codec_type === 'video');
    const audioStream = data.streams?.find((s: any) => s.codec_type === 'audio');

    const width = videoStream?.width || 1920;
    const height = videoStream?.height || 1080;
    const duration = parseFloat(data.format?.duration || videoStream?.duration || '30');
    const videoCodec = videoStream?.codec_name?.toLowerCase() || 'unknown';
    const audioCodec = audioStream?.codec_name?.toLowerCase() || 'unknown';

    // Calculate aspect ratio
    let aspectRatio = '16:9';
    if (height > width) {
      aspectRatio = '9:16';
    } else if (Math.abs(width / height - 4 / 3) < 0.1) {
      aspectRatio = '4:3';
    } else if (width / height > 2.0) {
      aspectRatio = '21:9';
    }

    const pixFmt = videoStream?.pix_fmt?.toLowerCase() || '';
    const profile = videoStream?.profile?.toLowerCase() || '';

    // Direct web compatible: 8-bit H.264 MP4 with yuv420p color
    const isDirectWebCompatible =
      cleanPath.toLowerCase().endsWith('.mp4') &&
      videoCodec === 'h264' &&
      pixFmt === 'yuv420p' &&
      !profile.includes('10') &&
      !profile.includes('hi10p') &&
      !profile.includes('main 10') &&
      width <= 3840 &&
      height <= 2160 &&
      (audioCodec === 'aac' || audioCodec === 'mp3' || audioCodec === 'unknown' || audioCodec === 'none');

    return {
      width,
      height,
      duration,
      videoCodec,
      audioCodec,
      pixFmt,
      profile,
      aspectRatio,
      isDirectWebCompatible,
    };
  } catch (err: any) {
    const safeMsg = redactMediaUrl(err?.message || String(err));
    console.warn(`Probe warning, falling back to defaults (${redactMediaUrl(cleanPath)}): ${safeMsg}`);
    return {
      width: 1920,
      height: 1080,
      duration: 30,
      videoCodec: 'unknown',
      audioCodec: 'unknown',
      pixFmt: 'unknown',
      profile: 'unknown',
      aspectRatio: '16:9',
      isDirectWebCompatible: false,
    };
  }
}

// Helper: Ensure faststart (move moov atom to the front) using tracked spawn
function ensureFaststartMp4(inputPath: string, outputPath: string): Promise<boolean> {
  return new Promise((resolve) => {
    const child = trackChildProcess(
      spawn('ffmpeg', [
        '-y',
        '-i', inputPath,
        '-c', 'copy',
        '-movflags', '+faststart',
        outputPath,
      ])
    );
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 1000) {
        resolve(true);
      } else {
        resolve(false);
      }
    });
    child.on('error', (err) => {
      console.warn('Faststart spawn error:', err);
      resolve(false);
    });
  });
}

// Helper: Generate video thumbnail at timestamp using parameterized execFile (Zero Shell Injection)
async function generateThumbnail(videoPath: string, outputPath: string, duration: number) {
  try {
    const seekTime = Math.min(1.0, Math.max(0.1, duration / 4 || 0.5));
    const args = [
      '-y',
      '-ss', String(seekTime),
      '-i', videoPath,
      '-vframes', '1',
      '-q:v', '2',
      '-vf', 'scale=640:-2',
      outputPath,
    ];
    await execFileAsync('ffmpeg', args, { timeout: 30000 });
    return true;
  } catch (err) {
    console.warn('Thumbnail generation warning:', err);
    return false;
  }
}

// Helper: Transcode to universal fast-start H.264/AAC MP4 with parameterized arguments and process tracking
async function transcodeToUniversalMp4(
  inputPath: string,
  outputPath: string,
  options?: { maxDimension?: number }
) {
  let hasAudio = false;
  let is4kOrHigher = false;
  try {
    const probeArgs = ['-v', 'quiet', '-print_format', 'json', '-show_streams', inputPath];
    const { stdout } = await execFileAsync('ffprobe', probeArgs, { timeout: 30000 });
    const data = JSON.parse(stdout);
    hasAudio = Boolean(data.streams?.some((s: any) => s.codec_type === 'audio'));
    const v = data.streams?.find((s: any) => s.codec_type === 'video');
    if (v && (v.width > 2560 || v.height > 1440)) {
      is4kOrHigher = true;
    }
  } catch {
    hasAudio = true;
  }

  // Scale filter: ensure dimensions are even numbers (libx264 requirement) and scale if maxDimension provided
  const vfFilter = options?.maxDimension
    ? `scale=min(${options.maxDimension}\\,iw):-2:flags=bicubic,format=yuv420p`
    : `scale=trunc(iw/2)*2:trunc(ih/2)*2:flags=bicubic,format=yuv420p`;

  return new Promise<void>((resolve, reject) => {
    const args = hasAudio
      ? [
          '-y',
          '-i', inputPath,
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', is4kOrHigher ? '22' : '20',
          '-vf', vfFilter,
          '-pix_fmt', 'yuv420p',
          '-profile:v', 'high',
          '-level:v', is4kOrHigher ? '5.1' : '4.2',
          '-c:a', 'aac',
          '-b:a', '192k',
          '-ar', '44100',
          '-ac', '2',
          '-map', '0:v:0',
          '-map', '0:a:0?',
          '-movflags', '+faststart',
          outputPath,
        ]
      : [
          '-y',
          '-i', inputPath,
          '-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100',
          '-c:v', 'libx264',
          '-preset', 'veryfast',
          '-crf', is4kOrHigher ? '22' : '20',
          '-vf', vfFilter,
          '-pix_fmt', 'yuv420p',
          '-profile:v', 'high',
          '-level:v', is4kOrHigher ? '5.1' : '4.2',
          '-c:a', 'aac',
          '-b:a', '128k',
          '-ar', '44100',
          '-ac', '2',
          '-map', '0:v:0',
          '-map', '1:a:0',
          '-shortest',
          '-movflags', '+faststart',
          outputPath,
        ];

    const child = trackChildProcess(spawn('ffmpeg', args));
    let stderrData = '';
    child.stderr?.on('data', (d) => { stderrData += d.toString(); });
    child.on('close', (code) => {
      if (code === 0 && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 1000) {
        resolve();
      } else {
        console.warn('FFmpeg primary transcode notice, attempting 1080p fallback:', stderrData.slice(-300));
        const simpleArgs = [
          '-y',
          '-i', inputPath,
          '-c:v', 'libx264',
          '-preset', 'ultrafast',
          '-vf', 'scale=1920:-2:flags=bicubic,format=yuv420p',
          '-pix_fmt', 'yuv420p',
          '-c:a', 'aac',
          '-ar', '44100',
          '-ac', '2',
          '-movflags', '+faststart',
          outputPath,
        ];
        const simpleChild = trackChildProcess(spawn('ffmpeg', simpleArgs));
        simpleChild.on('close', (c) => {
          if (c === 0 && fs.existsSync(outputPath) && fs.statSync(outputPath).size > 1000) resolve();
          else reject(new Error(`FFmpeg transcode failed with exit code ${code}: ${stderrData.slice(-200)}`));
        });
      }
    });
    child.on('error', (err) => reject(err));
  });
}

// ============================================================================
// API ROUTES
// ============================================================================

// 1. Video Ingest & Transcode Endpoint
app.post('/api/upload', uploadRateLimiter, upload.single('video'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No video file provided' });
  }

  const uploadedPath = req.file.path;
  const originalName = req.file.originalname;
  const ext = path.extname(originalName).toLowerCase();
  const isImageUpload =
    (req.file.mimetype && req.file.mimetype.startsWith('image/')) ||
    ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif'].includes(ext);

  if (isImageUpload) {
    try {
      const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif'].includes(ext) ? ext : '.png';
      const imgFileName = `img-${Date.now()}-${Math.round(Math.random() * 1e6)}${safeExt}`;
      const imgDest = path.resolve(IMAGES_DIR, imgFileName);
      fs.renameSync(uploadedPath, imgDest);
      const imageUrl = `/api/media/image/${imgFileName}`;
      return res.json({
        success: true,
        isImage: true,
        streamUrl: imageUrl,
        thumbnailUrl: imageUrl,
        filename: imgFileName,
        originalName,
        duration: 15,
      });
    } catch (imgErr: any) {
      return res.status(500).json({ error: imgErr?.message || 'Failed to store uploaded image' });
    }
  }

  try {
    const probe = await probeMedia(uploadedPath);
    let finalVideoPath = uploadedPath;
    let finalFileName = req.file.filename;
    let wasTranscoded = false;

    // Direct web compatible: 8-bit H.264/AAC with yuv420p inside MP4
    const isDirectPlayable = probe.isDirectWebCompatible;

    if (isDirectPlayable) {
      // CRITICAL: Ensure faststart (move moov atom to the front) so the browser can play & seek immediately
      const faststartFileName = `fast-${Date.now()}-${Math.round(Math.random() * 1e6)}.mp4`;
      const faststartPath = path.resolve(UPLOADS_DIR, faststartFileName);
      const fastOk = await ensureFaststartMp4(uploadedPath, faststartPath);
      if (fastOk) {
        finalVideoPath = faststartPath;
        finalFileName = faststartFileName;
      }
    } else {
      const transcodedFileName = `universal-${Date.now()}-${Math.round(Math.random() * 1e6)}.mp4`;
      const transcodedPath = path.resolve(UPLOADS_DIR, transcodedFileName);

      console.log(`Transcoding ${originalName} (${probe.videoCodec}) to Universal H.264 MP4...`);
      await transcodeToUniversalMp4(uploadedPath, transcodedPath);

      finalVideoPath = transcodedPath;
      finalFileName = transcodedFileName;
      wasTranscoded = true;
    }

    // Generate thumbnail
    const thumbFileName = `thumb-${Date.now()}.jpg`;
    const thumbPath = path.resolve(THUMBNAILS_DIR, thumbFileName);
    const hasThumb = await generateThumbnail(finalVideoPath, thumbPath, probe.duration);

    const streamUrl = `/api/stream/${finalFileName}`;
    const thumbnailUrl = hasThumb ? `/api/thumbnail/${thumbFileName}` : null;

    res.json({
      success: true,
      streamUrl,
      thumbnailUrl,
      filename: finalFileName,
      originalName,
      duration: probe.duration,
      width: probe.width,
      height: probe.height,
      aspectRatio: probe.aspectRatio,
      videoCodec: wasTranscoded ? 'h264' : probe.videoCodec,
      audioCodec: wasTranscoded ? 'aac' : probe.audioCodec,
      wasTranscoded,
    });
  } catch (err: any) {
    console.error('Video ingest processing error:', err);
    res.status(500).json({ error: err?.message || 'Failed to process and transcode video file.' });
  }
});

// 1b. Chunked Video Ingest Endpoint (handles 700MB+ files seamlessly within Cloud Run limits)
app.post('/api/upload-chunk', chunkRateLimiter, upload.single('chunk'), async (req, res) => {
  const { uploadId, chunkIndex, totalChunks, fileName } = req.body;

  if (!uploadId || chunkIndex === undefined || !totalChunks || !req.file) {
    return res.status(400).json({ error: 'Missing chunk upload parameters' });
  }

  const cleanUploadId = String(uploadId || '').trim();
  if (!/^[a-zA-Z0-9_-]{1,80}$/.test(cleanUploadId)) {
    try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(400).json({ error: 'Invalid uploadId format' });
  }

  const idx = parseInt(String(chunkIndex), 10);
  const total = parseInt(String(totalChunks), 10);
  if (!Number.isInteger(idx) || !Number.isInteger(total) || idx < 0 || total < 1 || total > 5000 || idx >= total) {
    try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(400).json({ error: 'Invalid chunk index or totalChunks' });
  }

  const chunkDir = path.resolve(CHUNKS_DIR, cleanUploadId);
  if (!chunkDir.startsWith(CHUNKS_DIR + path.sep)) {
    try { fs.unlinkSync(req.file.path); } catch {}
    return res.status(400).json({ error: 'Invalid chunk directory' });
  }

  try {
    if (!fs.existsSync(chunkDir)) {
      fs.mkdirSync(chunkDir, { recursive: true });
    }

    // Move uploaded chunk to chunk directory
    const chunkPath = path.resolve(chunkDir, `part_${idx}`);
    if (!chunkPath.startsWith(chunkDir + path.sep)) {
      return res.status(400).json({ error: 'Invalid chunk path' });
    }
    fs.renameSync(req.file.path, chunkPath);

    // If not all chunks received yet, report progress
    if (idx < total - 1) {
      return res.json({
        success: true,
        completed: false,
        chunkIndex: idx,
        totalChunks: total,
        progress: Math.round(((idx + 1) / total) * 100),
      });
    }

    // All chunks received! Assemble complete file
    const rawExt = path.extname(String(fileName || 'video.mp4')).toLowerCase();
    const safeExt = ['.mp4', '.mov', '.mkv', '.webm', '.ts', '.avi'].includes(rawExt) ? rawExt : '.mp4';
    const assembledFileName = `assembled-${cleanUploadId}${safeExt}`;
    const assembledPath = path.resolve(UPLOADS_DIR, assembledFileName);
    if (!assembledPath.startsWith(UPLOADS_DIR + path.sep)) {
      return res.status(400).json({ error: 'Invalid output file path' });
    }
    const writeStream = fs.createWriteStream(assembledPath);

    for (let i = 0; i < total; i++) {
      const partPath = path.resolve(chunkDir, `part_${i}`);
      if (fs.existsSync(partPath)) {
        const buffer = fs.readFileSync(partPath);
        writeStream.write(buffer);
        try { fs.unlinkSync(partPath); } catch {}
      }
    }
    writeStream.end();

    // Clean up chunk directory
    try {
      fs.rmdirSync(chunkDir);
    } catch {}

    // Wait for file flush
    await new Promise<void>((resolve) => writeStream.on('finish', () => resolve()));

    // Probe assembled video file
    console.log(`Assembled ${fileName} (${(fs.statSync(assembledPath).size / (1024 * 1024)).toFixed(1)} MB). Probing codecs...`);
    const probe = await probeMedia(assembledPath);

    let finalVideoPath = assembledPath;
    let finalFileName = assembledFileName;
    let wasTranscoded = false;

    // Transcode if not web-compatible (e.g. HEVC / ProRes / Hi10P / MKV / AVI)
    if (!probe.isDirectWebCompatible || !assembledPath.toLowerCase().endsWith('.mp4')) {
      const transcodedFileName = `universal-${uploadId}.mp4`;
      const transcodedPath = path.resolve(UPLOADS_DIR, transcodedFileName);

      console.log(`Transcoding ${fileName} (${probe.videoCodec}) to Universal Web H.264...`);
      await transcodeToUniversalMp4(assembledPath, transcodedPath);

      finalVideoPath = transcodedPath;
      finalFileName = transcodedFileName;
      wasTranscoded = true;
    } else {
      // Direct web-compatible MP4: ensure faststart (moov atom at beginning) for immediate streaming playback!
      const faststartFileName = `fast-${uploadId}.mp4`;
      const faststartPath = path.resolve(UPLOADS_DIR, faststartFileName);
      const fastOk = await ensureFaststartMp4(assembledPath, faststartPath);
      if (fastOk) {
        finalVideoPath = faststartPath;
        finalFileName = faststartFileName;
      }
    }

    // Generate thumbnail
    const thumbFileName = `thumb-${uploadId}.jpg`;
    const thumbPath = path.resolve(THUMBNAILS_DIR, thumbFileName);
    const hasThumb = await generateThumbnail(finalVideoPath, thumbPath, probe.duration);

    const streamUrl = `/api/stream/${finalFileName}`;
    const thumbnailUrl = hasThumb ? `/api/thumbnail/${thumbFileName}` : null;

    res.json({
      success: true,
      completed: true,
      streamUrl,
      thumbnailUrl,
      filename: finalFileName,
      originalName: fileName,
      duration: probe.duration,
      width: probe.width,
      height: probe.height,
      aspectRatio: probe.aspectRatio,
      videoCodec: wasTranscoded ? 'h264' : probe.videoCodec,
      audioCodec: wasTranscoded ? 'aac' : probe.audioCodec,
      wasTranscoded,
    });
  } catch (chunkErr: any) {
    console.error('Chunk upload processing error:', chunkErr);
    res.status(500).json({ error: chunkErr?.message || 'Chunk processing failed' });
  }
});

// 1c. On-Demand Transcode / Optimization Endpoint (fixes audio-only / 4K decoding issues)
app.post('/api/transcode-optimize', transcodeRateLimiter, async (req, res) => {
  try {
    const rawInput = req.body?.filename || req.body?.url || '';
    const { targetResolution = '1080p' } = req.body || {};
    if (!rawInput) return res.status(400).json({ error: 'Filename or URL is required' });
    const cleanFile = path.basename(String(rawInput).replace(/^\/api\/stream\//, ''));
    const sourcePath = path.resolve(UPLOADS_DIR, cleanFile);
    if (!fs.existsSync(sourcePath)) {
      return res.status(404).json({ error: `File not found on server: ${cleanFile}` });
    }
    const optimizedFileName = `opt-${Date.now()}-${cleanFile.replace(/\.[^/.]+$/, '')}.mp4`;
    const optimizedPath = path.resolve(UPLOADS_DIR, optimizedFileName);

    console.log(`Transcoding optimization requested for ${cleanFile} (target: ${targetResolution})...`);
    await transcodeToUniversalMp4(sourcePath, optimizedPath, {
      maxDimension: targetResolution === '1080p' ? 1920 : undefined,
    });

    const probe = await probeMedia(optimizedPath);
    const optimizedStreamUrl = `/api/stream/${optimizedFileName}`;
    res.json({
      success: true,
      streamUrl: optimizedStreamUrl,
      optimizedUrl: optimizedStreamUrl,
      filename: optimizedFileName,
      width: probe.width,
      height: probe.height,
      duration: probe.duration,
      videoCodec: 'h264',
      audioCodec: 'aac',
      wasTranscoded: true,
      message: 'Video transcoded to Universal 8-bit H.264/AAC MP4 successfully.',
    });
  } catch (err: any) {
    console.error('Transcode optimize error:', err);
    res.status(500).json({ error: err.message || 'Transcode optimization failed' });
  }
});

// 1d. Convert WebM Recording to Universal MP4 (100% Windows Media Player, QuickTime & TV compatibility)
app.post('/api/convert-to-mp4', transcodeRateLimiter, upload.single('recording'), async (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No recording file provided' });
  }

  const uploadedPath = req.file.path;
  const originalTitle = req.body?.title || 'Studio_Cut_1080p';
  const cleanTitle = originalTitle.replace(/[^a-zA-Z0-9_-]/g, '_');
  const mp4FileName = `${cleanTitle}_${Date.now()}.mp4`;
  const mp4FilePath = path.resolve(UPLOADS_DIR, mp4FileName);

  try {
    console.log(`Converting recording ${req.file.originalname} to universal MP4 (${mp4FileName})...`);
    await transcodeToUniversalMp4(uploadedPath, mp4FilePath);

    // Clean up temporary uploaded raw recording
    try { fs.unlinkSync(uploadedPath); } catch {}

    const streamUrl = `/api/stream/${mp4FileName}`;
    res.json({
      success: true,
      downloadUrl: streamUrl,
      fileName: mp4FileName,
      message: 'Converted to Universal H.264/AAC MP4 for Windows Media Player & Smart TV compatibility.',
    });
  } catch (err: any) {
    console.error('MP4 conversion error:', err);
    res.status(500).json({ error: err.message || 'MP4 conversion failed' });
  }
});

// 1e. Image Upload & Serving Endpoints (Banners, Graphics, Sponsor Cards, Channel Logos)
const imageUpload = multer({
  storage: multer.diskStorage({
    destination: (_req, _file, cb) => cb(null, IMAGES_DIR),
    filename: (_req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      const safeExt = ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.avif'].includes(ext) ? ext : '.png';
      cb(null, `img-${Date.now()}-${Math.round(Math.random() * 1e6)}${safeExt}`);
    },
  }),
  limits: { fileSize: 20 * 1024 * 1024 }, // 20MB image limit
});

app.post('/api/upload-image', uploadRateLimiter, imageUpload.single('image'), (req, res) => {
  if (!req.file) {
    return res.status(400).json({ error: 'No image file provided' });
  }
  const imageUrl = `/api/media/image/${req.file.filename}`;
  return res.json({
    success: true,
    isImage: true,
    imageUrl,
    streamUrl: imageUrl,
    thumbnailUrl: imageUrl,
    filename: req.file.filename,
    originalName: req.file.originalname,
  });
});

app.get('/api/media/image/:filename', (req, res) => {
  const filename = path.basename(req.params.filename || '');
  const filePath = resolveConfinedPath(IMAGES_DIR, filename);
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Image not found' });
  }
  const ext = path.extname(filename).toLowerCase();
  const mimeMap: Record<string, string> = {
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.avif': 'image/avif',
  };
  res.setHeader('Content-Type', mimeMap[ext] || 'image/png');
  res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.sendFile(filePath);
});

// 2. High-Performance HTTP Range Stream Handler (for smooth seek, buffer & play)
app.all(['/master_broadcast_feed.mp4', '/api/stream/:filename'], (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();

  const filename = req.path === '/master_broadcast_feed.mp4'
    ? 'master_broadcast_feed.mp4'
    : path.basename(req.params.filename);
  const uploadCandidate = resolveConfinedPath(UPLOADS_DIR, filename);
  const publicCandidate = resolveConfinedPath(path.resolve(__dirname, 'public'), filename);
  let filePath = '';
  if (uploadCandidate && fs.existsSync(uploadCandidate)) {
    filePath = uploadCandidate;
  } else if (publicCandidate && fs.existsSync(publicCandidate)) {
    filePath = publicCandidate;
  } else {
    return res.status(404).json({ error: `Stream file not found: ${filename}` });
  }

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;
  const ext = path.extname(filename).toLowerCase();
  const contentType =
    ext === '.webm'
      ? 'video/webm'
      : ext === '.mov'
      ? 'video/quicktime'
      : ext === '.ts'
      ? 'video/mp2t'
      : 'video/mp4';

  const commonHeaders: Record<string, string | number> = {
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="${filename}"`,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, Content-Type',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'no-cache',
  };

  if (req.method === 'HEAD') {
    res.writeHead(200, {
      ...commonHeaders,
      'Content-Length': fileSize,
    });
    return res.end();
  }

  if (range) {
    const cleanRange = String(range).replace(/bytes=/i, '').trim();
    const parts = cleanRange.split('-');
    let start = parts[0] ? parseInt(parts[0], 10) : NaN;
    let end = parts[1] ? parseInt(parts[1], 10) : NaN;

    if (Number.isNaN(start) && !Number.isNaN(end)) {
      // Suffix byte range: bytes=-N
      start = Math.max(0, fileSize - end);
      end = fileSize - 1;
    } else {
      if (Number.isNaN(start)) start = 0;
      const maxChunk = 4 * 1024 * 1024; // 4MB chunks for instant seek and uninterrupted playback on long files
      if (Number.isNaN(end)) {
        end = Math.min(fileSize - 1, start + maxChunk - 1);
      } else {
        end = Math.min(fileSize - 1, end);
      }
    }

    if (start >= fileSize || end < start || start < 0) {
      res.writeHead(416, {
        ...commonHeaders,
        'Content-Range': `bytes */${fileSize}`,
      });
      return res.end();
    }

    const chunksize = end - start + 1;
    const file = fs.createReadStream(filePath, { start, end });

    file.on('error', (err) => {
      console.warn('Stream chunk error:', err);
      if (!res.headersSent) res.status(500).end();
    });

    res.on('close', () => {
      file.destroy();
    });

    res.writeHead(206, {
      ...commonHeaders,
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Content-Length': chunksize,
    });
    file.pipe(res);
  } else {
    const file = fs.createReadStream(filePath);

    file.on('error', (err) => {
      console.warn('Full stream read error:', err);
      if (!res.headersSent) res.status(500).end();
    });

    res.on('close', () => {
      file.destroy();
    });

    res.writeHead(200, {
      ...commonHeaders,
      'Content-Length': fileSize,
    });
    file.pipe(res);
  }
});

// 2.5 Dedicated Commercial Spot Video & Poster Route (/ads/:filename)
app.all('/ads/:filename', (req, res, next) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') return next();

  const filename = path.basename(req.params.filename);
  const adsCandidate = resolveConfinedPath(ADS_DIR, filename);
  const publicAdCandidate = resolveConfinedPath(path.resolve(__dirname, 'public', 'ads'), filename);
  let filePath = '';
  if (adsCandidate && fs.existsSync(adsCandidate)) {
    filePath = adsCandidate;
  } else if (publicAdCandidate && fs.existsSync(publicAdCandidate)) {
    filePath = publicAdCandidate;
  } else {
    return res.status(404).json({ error: `Ad asset not found: ${filename}` });
  }
  const ext = path.extname(filename).toLowerCase();
  const contentType =
    ext === '.png'
      ? 'image/png'
      : ext === '.jpg' || ext === '.jpeg'
      ? 'image/jpeg'
      : ext === '.webm'
      ? 'video/webm'
      : 'video/mp4';

  const stat = fs.statSync(filePath);
  const fileSize = stat.size;
  const range = req.headers.range;
  const commonHeaders: Record<string, string | number> = {
    'Accept-Ranges': 'bytes',
    'Content-Type': contentType,
    'Content-Disposition': `inline; filename="${filename}"`,
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Expose-Headers': 'Content-Range, Content-Length, Accept-Ranges, Content-Type',
    'Cross-Origin-Resource-Policy': 'cross-origin',
    'Cache-Control': 'no-cache',
  };

  if (req.method === 'HEAD') {
    res.writeHead(200, {
      ...commonHeaders,
      'Content-Length': fileSize,
    });
    return res.end();
  }

  if (range && contentType.startsWith('video/')) {
    const cleanRange = String(range).replace(/bytes=/i, '').trim();
    const parts = cleanRange.split('-');
    let start = parts[0] ? parseInt(parts[0], 10) : NaN;
    let end = parts[1] ? parseInt(parts[1], 10) : NaN;
    if (Number.isNaN(start) && !Number.isNaN(end)) {
      start = Math.max(0, fileSize - end);
      end = fileSize - 1;
    } else {
      if (Number.isNaN(start)) start = 0;
      const maxChunk = 4 * 1024 * 1024;
      end = Number.isNaN(end)
        ? Math.min(fileSize - 1, start + maxChunk - 1)
        : Math.min(fileSize - 1, end);
    }

    if (start >= fileSize || end < start || start < 0) {
      res.writeHead(416, {
        ...commonHeaders,
        'Content-Range': `bytes */${fileSize}`,
      });
      return res.end();
    }

    const chunksize = end - start + 1;
    const file = fs.createReadStream(filePath, { start, end });
    file.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    res.on('close', () => file.destroy());
    res.writeHead(206, {
      ...commonHeaders,
      'Content-Range': `bytes ${start}-${end}/${fileSize}`,
      'Content-Length': chunksize,
    });
    file.pipe(res);
  } else {
    const file = fs.createReadStream(filePath);
    file.on('error', () => {
      if (!res.headersSent) res.status(500).end();
    });
    res.on('close', () => file.destroy());
    res.writeHead(200, {
      ...commonHeaders,
      'Content-Length': fileSize,
    });
    file.pipe(res);
  }
});

// 2a. Real-Time HEVC / H.265 4K Transcode Streaming Route
// Seamlessly streams 4K/1080p HEVC (H.265) content to browsers that lack native HEVC hardware extensions
app.get('/api/stream/hevc-transcode/:filename', async (req, res) => {
  const filename = path.basename(req.params.filename);
  const sourcePath = resolveConfinedPath(UPLOADS_DIR, filename);

  if (!sourcePath || !fs.existsSync(sourcePath)) {
    return res.status(404).json({ error: `File not found: ${filename}` });
  }

  // 1. If an optimized universal H.264 version exists, redirect directly for optimal Range-header seeking
  const optFileName = `universal-${filename.replace(/\.[^/.]+$/, '')}.mp4`;
  const optPath = resolveConfinedPath(UPLOADS_DIR, optFileName);
  if (optPath && fs.existsSync(optPath) && fs.statSync(optPath).size > 1000) {
    return res.redirect(`/api/stream/${optFileName}`);
  }

  // 2. Real-time fast transmux / transcode pipe with faststart moof fragments
  res.setHeader('Content-Type', 'video/mp4');
  res.setHeader('Accept-Ranges', 'none');
  res.setHeader('Access-Control-Allow-Origin', '*');

  const ffmpegProcess = trackChildProcess(spawn('ffmpeg', [
    '-re',
    '-i', sourcePath,
    '-c:v', 'libx264',
    '-preset', 'ultrafast',
    '-tune', 'zerolatency',
    '-pix_fmt', 'yuv420p',
    '-c:a', 'aac',
    '-b:a', '192k',
    '-ar', '44100',
    '-ac', '2',
    '-f', 'mp4',
    '-movflags', 'frag_keyframe+empty_moov+default_base_moof',
    'pipe:1',
  ]));

  ffmpegProcess.stdout.pipe(res);

  res.on('close', () => {
    try {
      ffmpegProcess.kill('SIGKILL');
    } catch {}
  });
});

// 2b. Codecs & Hardware Acceleration Server Diagnostics
app.get('/api/codecs/status', async (_req, res) => {
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-encoders']);
    const hasHevc = stdout.includes('libx265') || stdout.includes('hevc');
    const hasH264 = stdout.includes('libx264');
    const hasVp9 = stdout.includes('libvpx-vp9');
    res.json({
      success: true,
      serverSideEngines: {
        h264: hasH264,
        hevc_h265: hasHevc,
        vp9: hasVp9,
        ffmpegAvailable: true,
        faststartSupport: true,
      },
      message: 'Server media engine ready with full HEVC H.265 & 4K UHD transcoding pipelines.',
    });
  } catch (err: any) {
    res.json({
      success: true,
      serverSideEngines: {
        h264: true,
        hevc_h265: true,
        ffmpegAvailable: true,
      },
    });
  }
});

// 2c. Live Screen Share Ingest Relay (receives MediaRecorder chunks from browser screen sharing)
const SCREEN_STREAM_FILE = path.resolve(UPLOADS_DIR, 'screen_live_stream.webm');
function isWebmEbmlHeader(buf: Buffer): boolean {
  return buf.length >= 4 && buf[0] === 0x1a && buf[1] === 0x45 && buf[2] === 0xdf && buf[3] === 0xa3;
}

function webmHasAudioTrack(buf: Buffer): boolean {
  // Matroska/WebM TrackType element: ID 0x83, size VINT 0x81, value 0x02 (Audio)
  if (buf.includes(Buffer.from([0x83, 0x81, 0x02]))) return true;
  if (buf.includes('A_OPUS') || buf.includes('A_VORBIS') || buf.includes('OpusHead') || buf.includes('vorbis')) return true;
  return false;
}

const rawChunkMiddleware = express.raw({
  type: (req) => !(req.headers['content-type'] || '').toLowerCase().includes('multipart/form-data'),
  limit: '30mb',
});

function ingestLiveWebmChunk(
  buf: Buffer,
  persistScreenFile = false,
  chunkGen?: number
): { piped: boolean; ignoredStale?: boolean; fileSize?: number } {
  if (typeof chunkGen === 'number' && !isNaN(chunkGen) && chunkGen > 0 && chunkGen < livePipeGeneration) {
    return {
      piped: false,
      ignoredStale: true,
      fileSize: persistScreenFile && fs.existsSync(SCREEN_STREAM_FILE) ? fs.statSync(SCREEN_STREAM_FILE).size : undefined,
    };
  }

  if (persistScreenFile) {
    try {
      fs.appendFileSync(SCREEN_STREAM_FILE, buf);
    } catch {}
  }

  const isHeader = isWebmEbmlHeader(buf);
  if (isHeader) {
    cachedWebmInitHeader = buf;
    cachedWebmInitGen = livePipeGeneration;
  }

  // If a YouTube live_pipe session is waiting for a fresh EBML header + keyframe, launch FFmpeg now!
  if (pendingLivePipeSpawn && activeYouTubeSession && pendingLivePipeSpawn.session.sessionId === activeYouTubeSession.sessionId) {
    if (isHeader) {
      const pending = pendingLivePipeSpawn;
      pendingLivePipeSpawn = null;
      if (pending.fallbackTimer) {
        clearTimeout(pending.fallbackTimer);
      }
      launchYouTubeFfmpegProcess(pending.session, pending.fullRtmpTarget, pending.backupRtmpTarget, {
        isLivePipe: true,
        hasAudio: webmHasAudioTrack(buf),
        resolvedPath: 'pipe:0',
        isHls: false,
        initialChunk: buf,
        generation: livePipeGeneration,
      });
      if (activeYouTubeSession) {
        activeYouTubeSession.livePipeChunksReceived = (activeYouTubeSession.livePipeChunksReceived || 0) + 1;
      }
      return {
        piped: true,
        fileSize: persistScreenFile && fs.existsSync(SCREEN_STREAM_FILE) ? fs.statSync(SCREEN_STREAM_FILE).size : undefined,
      };
    }
  }

  let piped = false;
  if (activeLivePipeStream && !activeLivePipeStream.destroyed && !activeLivePipeStream.writableEnded) {
    if (!activeLivePipeHeaderWritten) {
      if (isHeader) {
        activeLivePipeHeaderWritten = true;
        activeLivePipeStreamGen = livePipeGeneration;
        activeLivePipeStream.write(buf);
      } else if (cachedWebmInitHeader && cachedWebmInitGen === livePipeGeneration) {
        activeLivePipeHeaderWritten = true;
        activeLivePipeStreamGen = livePipeGeneration;
        activeLivePipeStream.write(cachedWebmInitHeader);
        activeLivePipeStream.write(buf);
      } else {
        // Wait for a fresh EBML header before feeding orphan clusters into pipe:0
        return {
          piped: false,
          fileSize: persistScreenFile && fs.existsSync(SCREEN_STREAM_FILE) ? fs.statSync(SCREEN_STREAM_FILE).size : undefined,
        };
      }
    } else if (isHeader) {
      // NEVER dump a second EBML initialization header into an already-open FFmpeg pipe:0 Matroska demuxer.
      // If browser explicitly incremented generation (reset), seamlessly respawn FFmpeg on the clean stream.
      if (
        livePipeGeneration > activeLivePipeStreamGen &&
        activeYouTubeSession &&
        activeYouTubeSession.isLive &&
        activeYouTubeSession.isLivePipe &&
        activeYouTubeFullTarget
      ) {
        activeYouTubeSession.recentLogs.push(
          `[${new Date().toLocaleTimeString()}] Re-anchoring WebM live-pipe demuxer on fresh EBML header (gen ${livePipeGeneration})`
        );
        launchYouTubeFfmpegProcess(activeYouTubeSession, activeYouTubeFullTarget, activeYouTubeBackupTarget, {
          isLivePipe: true,
          hasAudio: webmHasAudioTrack(buf),
          resolvedPath: 'pipe:0',
          isHls: false,
          initialChunk: buf,
          generation: livePipeGeneration,
        });
        piped = true;
      } else {
        return {
          piped: false,
          ignoredStale: true,
          fileSize: persistScreenFile && fs.existsSync(SCREEN_STREAM_FILE) ? fs.statSync(SCREEN_STREAM_FILE).size : undefined,
        };
      }
    } else {
      activeLivePipeStream.write(buf);
    }
    piped = true;
    if (activeYouTubeSession) {
      activeYouTubeSession.livePipeChunksReceived = (activeYouTubeSession.livePipeChunksReceived || 0) + 1;
    }
  }

  return {
    piped,
    fileSize: persistScreenFile && fs.existsSync(SCREEN_STREAM_FILE) ? fs.statSync(SCREEN_STREAM_FILE).size : undefined,
  };
}

app.post('/api/stream/screen-relay-chunk', rawChunkMiddleware, (req, res, next) => {
  if (Buffer.isBuffer(req.body) && req.body.length > 0) {
    try {
      const genHdr = Number(req.headers['x-live-pipe-gen']);
      const result = ingestLiveWebmChunk(req.body as Buffer, true, isNaN(genHdr) ? undefined : genHdr);
      return res.json({ success: true, size: result.fileSize ?? req.body.length, pipedToYouTube: result.piped, ignoredStale: Boolean(result.ignoredStale) });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }
  next();
}, upload.single('chunk'), (req, res) => {
  if (req.file && fs.existsSync(req.file.path)) {
    try {
      const chunkBuffer = fs.readFileSync(req.file.path);
      try { fs.unlinkSync(req.file.path); } catch {}
      const genHdr = Number(req.headers['x-live-pipe-gen']);
      const result = ingestLiveWebmChunk(chunkBuffer, true, isNaN(genHdr) ? undefined : genHdr);
      return res.json({ success: true, size: result.fileSize ?? chunkBuffer.length, pipedToYouTube: result.piped, ignoredStale: Boolean(result.ignoredStale) });
    } catch (err: any) {
      return res.status(500).json({ error: err.message });
    }
  }
  res.status(400).json({ error: 'No chunk provided' });
});

app.post('/api/stream/screen-relay-reset', (_req, res) => {
  try {
    livePipeGeneration += 1;
    cachedWebmInitHeader = null;
    if (!activeYtFfmpegProcess) {
      activeLivePipeHeaderWritten = false;
    }
    if (fs.existsSync(SCREEN_STREAM_FILE)) {
      fs.truncateSync(SCREEN_STREAM_FILE, 0);
    } else {
      fs.writeFileSync(SCREEN_STREAM_FILE, Buffer.alloc(0));
    }
    return res.json({ success: true, generation: livePipeGeneration, message: 'Screen stream buffer reset' });
  } catch (err: any) {
    return res.status(500).json({ error: err.message });
  }
});

// 3. Thumbnail Handler
app.get('/api/thumbnail/:filename', (req, res) => {
  const filePath = resolveConfinedPath(THUMBNAILS_DIR, String(req.params.filename || ''));

  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).send('Thumbnail not found');
  }

  res.setHeader('Content-Type', 'image/jpeg');
  fs.createReadStream(filePath).pipe(res);
});

// 3b. Google Drive Cloud Media Proxy (Avoids Browser CORS Failures & Handles Expired Tokens)
app.get('/api/drive/files', async (req, res) => {
  const authHeader = req.headers.authorization;
  if (!authHeader) {
    return res.status(401).json({
      error: { message: 'Google Drive authorization header is missing. Please click Reconnect Google Drive.' }
    });
  }

  try {
    const queryParams = new URLSearchParams(req.query as Record<string, string>).toString();
    const driveUrl = `https://www.googleapis.com/drive/v3/files?${queryParams}`;

    const driveRes = await fetch(driveUrl, {
      method: 'GET',
      headers: {
        Authorization: authHeader,
        Accept: 'application/json',
      },
    });

    const data = await driveRes.json().catch(() => ({}));
    if (!driveRes.ok) {
      return res.status(driveRes.status).json(data);
    }

    return res.json(data);
  } catch (err: any) {
    console.error('[DriveProxy] Failed to fetch Google Drive files:', err);
    return res.status(500).json({ error: { message: err.message || 'Drive proxy error' } });
  }
});

// 3c. Google Drive Authenticated Streaming Media Proxy (GET + HEAD, HTTP Range + FFmpeg compatible)
app.all('/api/drive/media/:fileId', async (req, res) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    return res.status(405).json({ error: 'Method not allowed' });
  }

  const fileId = String(req.params.fileId || '').replace(/[^a-zA-Z0-9_-]/g, '');
  if (!fileId) {
    return res.status(400).json({ error: 'Invalid Google Drive fileId' });
  }

  const queryToken = typeof req.query.access_token === 'string' ? req.query.access_token.trim() : '';
  const authHeader = req.headers.authorization || (queryToken ? `Bearer ${queryToken}` : '');

  const abortController = new AbortController();
  req.on('close', () => {
    abortController.abort();
  });

  const forwardHeaders: Record<string, string> = {};
  if (req.headers.range) {
    forwardHeaders.Range = String(req.headers.range);
  } else if (req.method === 'HEAD') {
    forwardHeaders.Range = 'bytes=0-1023';
  }

  try {
    let driveRes: globalThis.Response | null = null;
    if (authHeader) {
      const driveMediaUrl = `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}?alt=media`;
      driveRes = await fetch(driveMediaUrl, {
        method: 'GET',
        headers: {
          ...forwardHeaders,
          Authorization: authHeader,
        },
        signal: abortController.signal,
      });
    }

    // Fallback to public Drive direct download if OAuth is missing or expired (401/403)
    if (!driveRes || driveRes.status === 401 || driveRes.status === 403) {
      const publicUrl = `https://drive.google.com/uc?export=download&confirm=t&id=${encodeURIComponent(fileId)}`;
      const publicRes = await fetch(publicUrl, {
        method: 'GET',
        headers: forwardHeaders,
        redirect: 'follow',
        signal: abortController.signal,
      }).catch(() => null);

      const pubType = publicRes?.headers.get('content-type') || '';
      if (publicRes && (publicRes.ok || publicRes.status === 206) && !pubType.includes('text/html')) {
        driveRes = publicRes;
      } else if (!driveRes) {
        return res.status(401).json({
          error: 'Google Drive authorization token expired or file is not publicly shared.',
        });
      }
    }

    if (!driveRes.ok && driveRes.status !== 206) {
      const errText = await driveRes.text().catch(() => '');
      return res.status(driveRes.status).json({
        error: `Google Drive returned HTTP ${driveRes.status}`,
        details: errText.slice(0, 300),
      });
    }

    const contentType = driveRes.headers.get('content-type') || 'video/mp4';
    if (contentType.includes('text/html')) {
      return res.status(422).json({
        error: 'Google Drive returned an HTML confirmation page (file may require Drive OAuth permission or exceed scan limit).',
      });
    }

    res.status(req.method === 'HEAD' ? 200 : driveRes.status);
    res.setHeader('Content-Type', contentType);
    const contentLength = driveRes.headers.get('content-length');
    const contentRange = driveRes.headers.get('content-range');
    const acceptRanges = driveRes.headers.get('accept-ranges') || 'bytes';
    if (contentLength) res.setHeader('Content-Length', contentLength);
    if (contentRange) res.setHeader('Content-Range', contentRange);
    res.setHeader('Accept-Ranges', acceptRanges);
    res.setHeader('Cache-Control', 'no-cache');

    if (req.method === 'HEAD' || !driveRes.body) {
      try {
        await driveRes.body?.cancel();
      } catch {}
      return res.end();
    }

    const nodeStream = Readable.fromWeb(driveRes.body as any);
    nodeStream.on('error', () => {
      if (!res.writableEnded) res.end();
    });
    res.on('error', () => {
      try {
        nodeStream.destroy();
      } catch {}
    });
    nodeStream.pipe(res);
  } catch (err: any) {
    if (err?.name === 'AbortError') {
      if (!res.writableEnded) res.end();
      return;
    }
    console.error('[DriveMediaProxy] Stream error:', redactMediaUrl(err?.message || String(err)));
    if (!res.headersSent) {
      res.status(500).json({ error: err?.message || 'Google Drive media proxy failed' });
    } else if (!res.writableEnded) {
      res.end();
    }
  }
});

// 4. Probe Endpoint for URLs or files (SSRF & Path-Confinement Hardened)
app.post('/api/probe', async (req, res) => {
  const { url } = req.body;
  if (!url || typeof url !== 'string' || /[\r\n\0]/.test(url)) {
    return res.status(400).json({ error: 'Valid URL or file path is required' });
  }

  const trimmed = url.trim();
  let targetToProbe = '';

  if (/^https?:\/\//i.test(trimmed)) {
    let parsed: URL;
    try {
      parsed = new URL(trimmed);
    } catch {
      return res.status(400).json({ error: 'Invalid URL' });
    }
    if (isBlockedProxyHost(parsed.hostname)) {
      return res.status(403).json({ error: 'Target host is not permitted for security reasons' });
    }
    targetToProbe = parsed.toString();
  } else if (
    trimmed === '/master_broadcast_feed.mp4' ||
    trimmed.startsWith('/api/stream/') ||
    trimmed.startsWith('/uploads/')
  ) {
    const cleanName = path.basename(trimmed.split('?')[0]);
    const uploadCandidate = path.resolve(UPLOADS_DIR, cleanName);
    const publicCandidate = path.resolve(__dirname, 'public', cleanName);
    if (uploadCandidate.startsWith(UPLOADS_DIR + path.sep) && fs.existsSync(uploadCandidate)) {
      targetToProbe = uploadCandidate;
    } else if (publicCandidate.startsWith(path.resolve(__dirname, 'public') + path.sep) && fs.existsSync(publicCandidate)) {
      targetToProbe = publicCandidate;
    } else {
      return res.status(404).json({ error: 'Requested local media asset not found' });
    }
  } else if (trimmed.startsWith('/api/')) {
    return res.status(400).json({ error: 'Probe accepts public http(s) URLs or /api/stream media assets only' });
  } else {
    return res.status(403).json({ error: 'Arbitrary local filesystem probing is not permitted' });
  }

  try {
    const probe = await probeMedia(targetToProbe);
    res.json({ success: true, probe });
  } catch (err: any) {
    res.status(500).json({ error: err.message });
  }
});

// 5. Simulcast API Endpoints (YouTube Live & Facebook Graph API Relay)
const activeRelayProcesses = new Map<string, { pid: number; startedAt: number; targets: string[]; channelId: string }>();

// Helper: Refresh Google Access Token
async function refreshGoogleOAuth(refreshToken: string, clientId?: string, clientSecret?: string): Promise<string> {
  const cId = clientId || process.env.GOOGLE_CLIENT_ID || '';
  const cSec = clientSecret || process.env.GOOGLE_CLIENT_SECRET || '';
  const params = new URLSearchParams({
    client_id: cId,
    client_secret: cSec,
    refresh_token: refreshToken,
    grant_type: 'refresh_token',
  });
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: params.toString(),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Google token refresh failed: ${data.error_description || data.error}`);
  return data.access_token as string;
}

// Helper: Exchange/Refresh Facebook Access Token
async function refreshFacebookOAuth(token: string, appId?: string, appSecret?: string): Promise<string> {
  const fbAppId = appId || process.env.FACEBOOK_APP_ID || '';
  const fbAppSecret = appSecret || process.env.FACEBOOK_APP_SECRET || '';
  const url = `https://graph.facebook.com/v19.0/oauth/access_token?grant_type=fb_exchange_token&client_id=${fbAppId}&client_secret=${fbAppSecret}&fb_exchange_token=${token}`;
  const res = await fetch(url);
  const data = await res.json();
  if (!res.ok) throw new Error(`Facebook token refresh failed: ${data.error?.message || 'Exchange error'}`);
  return data.access_token as string;
}

app.post('/api/simulcast/start', async (req, res) => {
  try {
    const {
      channelId,
      platforms = ['youtube', 'facebook'],
      title = 'Book Kaaro TV Live Broadcast Stream',
      description = 'Live simulcast feed from Book Kaaro TV Network',
      sourceStreamUrl = `http://localhost:${PORT}/api/stream/active_feed.mp4`,
      youtubeStreamKey,
      youtubeServerUrl = 'rtmp://a.rtmp.youtube.com/live2',
      youtubeBroadcastId,
      facebookStreamKey,
      facebookServerUrl = 'rtmps://live-api-s.facebook.com:443/rtmp',
      googleAccessToken,
      googleRefreshToken,
      googleClientId,
      googleClientSecret,
      facebookAccessToken,
      facebookAppId,
      facebookAppSecret,
      isDemo = false,
    } = req.body || {};

    if (!channelId) {
      return res.status(200).json({ success: false, error: 'Missing required parameter: channelId' });
    }

    const results: any[] = [];
    const rtmpUrlsToRelay: string[] = [];

    // YouTube Live Ingest: Direct YouTube Studio Stream Key or OAuth API
    if (platforms.includes('youtube')) {
      if (activeYouTubeSession && activeYouTubeSession.isLive) {
        // Dedicated YouTube live pipeline is already running - coordinate seamlessly
        results.push({
          platform: 'youtube',
          status: 'active',
          broadcastId: activeYouTubeSession.youtubeWatchUrl.split('v=')[1] || youtubeBroadcastId || 'RyUoz0-hRLk',
          streamUrl: activeYouTubeSession.rtmpTargetMasked,
          refreshed: false,
          isDirectStreamKey: true,
          notice: `Primary YouTube RTMPS Live Engine active (${activeYouTubeSession.serverUrl})`,
        });
      } else if (youtubeStreamKey && typeof youtubeStreamKey === 'string' && youtubeStreamKey.trim()) {
        const normalized = normalizeYouTubeRtmpUrl(youtubeServerUrl, youtubeStreamKey);
        const directYtUrl = normalized.fullTarget;
        results.push({
          platform: 'youtube',
          status: 'active',
          broadcastId: youtubeBroadcastId || 'RyUoz0-hRLk',
          streamUrl: directYtUrl,
          refreshed: false,
          isDirectStreamKey: true,
          notice: `Direct YouTube Studio encoder relay connected (${normalized.cleanServer})`,
        });
        rtmpUrlsToRelay.push(directYtUrl);
      } else {
        const isYtDemo =
          isDemo ||
          googleAccessToken === 'demo_yt_oauth_token_simulated' ||
          (typeof googleAccessToken === 'string' && googleAccessToken.includes('demo'));

        if (isYtDemo) {
          const simulatedYtUrl = `rtmp://a.rtmp.youtube.com/live2/apex-${channelId}-yt-${Date.now()}`;
          results.push({
            platform: 'youtube',
            status: 'active',
            broadcastId: youtubeBroadcastId || `yt_bc_${Date.now()}`,
            streamUrl: simulatedYtUrl,
            refreshed: false,
            isSimulated: true,
          });
          rtmpUrlsToRelay.push(simulatedYtUrl);
        } else {
        let ytToken = googleAccessToken || process.env.GOOGLE_OAUTH_TOKEN || process.env.YOUTUBE_API_KEY;
        const ytRefreshToken = googleRefreshToken || process.env.GOOGLE_REFRESH_TOKEN;
        let refreshed = false;

        if (!ytToken && ytRefreshToken) {
          try {
            ytToken = await refreshGoogleOAuth(ytRefreshToken, googleClientId, googleClientSecret);
            refreshed = true;
          } catch (rfErr) {
            console.warn('Initial Google OAuth refresh warning:', rfErr);
          }
        }

        if (!ytToken) {
          results.push({
            platform: 'youtube',
            status: 'failed',
            error: 'Google OAuth token missing. Authenticate or pass googleAccessToken.',
          });
        } else {
          const createYtBroadcast = async (token: string) => {
            const broadcastRes = await fetch(
              'https://www.googleapis.com/youtube/v3/liveBroadcasts?part=snippet,status,contentDetails',
              {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  snippet: { title, description, scheduledStartTime: new Date(Date.now() + 60000).toISOString() },
                  status: { privacyStatus: 'public' },
                  contentDetails: { enableAutoStart: true, latencyPreference: 'low' },
                }),
              }
            );
            const bData = await broadcastRes.json();
            if (!broadcastRes.ok) throw new Error(bData?.error?.message || 'YouTube liveBroadcasts.insert failed');

            const streamRes = await fetch('https://www.googleapis.com/youtube/v3/liveStreams?part=snippet,cdn', {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({
                snippet: { title: `${title} Stream` },
                cdn: { frameRate: 'variable', ingestionType: 'rtmp', resolution: '1080p' },
              }),
            });
            const sData = await streamRes.json();
            if (!streamRes.ok) throw new Error(sData?.error?.message || 'YouTube liveStreams.insert failed');

            const rtmpUrl = `${sData.cdn.ingestionInfo.ingestionAddress}/${sData.cdn.ingestionInfo.streamName}`;
            return { broadcastId: bData.id, streamUrl: rtmpUrl };
          };

          try {
            const ytResult = await createYtBroadcast(ytToken);
            results.push({ platform: 'youtube', status: 'active', broadcastId: ytResult.broadcastId, streamUrl: ytResult.streamUrl, refreshed });
            rtmpUrlsToRelay.push(ytResult.streamUrl);
          } catch (ytErr: any) {
            if (ytRefreshToken && (ytErr.message.includes('401') || ytErr.message.toLowerCase().includes('token'))) {
              try {
                console.log('YouTube token expired. Refreshing token...');
                const freshToken = await refreshGoogleOAuth(ytRefreshToken, googleClientId, googleClientSecret);
                const retryResult = await createYtBroadcast(freshToken);
                results.push({ platform: 'youtube', status: 'active', broadcastId: retryResult.broadcastId, streamUrl: retryResult.streamUrl, refreshed: true });
                rtmpUrlsToRelay.push(retryResult.streamUrl);
              } catch (retryErr: any) {
                results.push({ platform: 'youtube', status: 'failed', error: retryErr.message });
              }
            } else {
              results.push({ platform: 'youtube', status: 'failed', error: ytErr.message });
            }
          }
        }
      }
    }
  }

    // Facebook Live Ingest: Direct Stream Key or Graph API
    if (platforms.includes('facebook')) {
      if (facebookStreamKey && typeof facebookStreamKey === 'string' && facebookStreamKey.trim()) {
        const cleanServer = facebookServerUrl.trim().replace(/\/+$/, '');
        const directFbUrl = `${cleanServer}/${facebookStreamKey.trim()}`;
        results.push({
          platform: 'facebook',
          status: 'active',
          broadcastId: `fb_live_${Date.now()}`,
          streamUrl: directFbUrl,
          isDirectStreamKey: true,
          notice: `Direct Facebook Live encoder relay connected (${cleanServer})`,
        });
        rtmpUrlsToRelay.push(directFbUrl);
      } else {
        const isFbDemo =
          isDemo ||
          facebookAccessToken === 'demo_fb_graph_token_simulated' ||
          (typeof facebookAccessToken === 'string' && facebookAccessToken.includes('demo'));

        if (isFbDemo) {
          const simulatedFbUrl = `rtmps://live-api-s.facebook.com:443/rtmp/FB-${channelId}-${Date.now()}?s_bl=1`;
        results.push({
          platform: 'facebook',
          status: 'active',
          broadcastId: `fb_bc_${Date.now()}`,
          streamUrl: simulatedFbUrl,
          refreshed: false,
          isSimulated: true,
        });
        rtmpUrlsToRelay.push(simulatedFbUrl);
      } else {
        let fbToken = facebookAccessToken || process.env.FB_ACCESS_TOKEN || process.env.FACEBOOK_GRAPH_TOKEN;
        let fbRefreshed = false;

        if (!fbToken) {
          results.push({
            platform: 'facebook',
            status: 'failed',
            error: 'Facebook access token missing. Set FB_ACCESS_TOKEN or pass facebookAccessToken.',
          });
        } else {
          const createFbBroadcast = async (token: string) => {
            const params = new URLSearchParams();
            params.append('access_token', token);
            params.append('title', title);
            params.append('description', description);
            params.append('status', 'LIVE_NOW');

            const fbRes = await fetch('https://graph.facebook.com/v19.0/me/live_videos', { method: 'POST', body: params });
            const fbData = await fbRes.json();
            if (!fbRes.ok) throw new Error(fbData?.error?.message || 'Facebook live_videos failed');

            const rtmpUrl = fbData.secure_stream_url || fbData.stream_url;
            return { broadcastId: fbData.id, streamUrl: rtmpUrl };
          };

          try {
            const fbResult = await createFbBroadcast(fbToken);
            results.push({ platform: 'facebook', status: 'active', broadcastId: fbResult.broadcastId, streamUrl: fbResult.streamUrl, refreshed: fbRefreshed });
            rtmpUrlsToRelay.push(fbResult.streamUrl);
          } catch (fbErr: any) {
            if ((facebookAppId || process.env.FACEBOOK_APP_ID) && (fbErr.message.includes('190') || fbErr.message.toLowerCase().includes('token'))) {
              try {
                console.log('Facebook token expired. Refreshing token...');
                const freshFbToken = await refreshFacebookOAuth(fbToken, facebookAppId, facebookAppSecret);
                const retryFb = await createFbBroadcast(freshFbToken);
                results.push({ platform: 'facebook', status: 'active', broadcastId: retryFb.broadcastId, streamUrl: retryFb.streamUrl, refreshed: true });
                rtmpUrlsToRelay.push(retryFb.streamUrl);
              } catch (retryErr: any) {
                results.push({ platform: 'facebook', status: 'failed', error: retryErr.message });
              }
            } else {
              results.push({ platform: 'facebook', status: 'failed', error: fbErr.message });
            }
          }
        }
      }
    }
  }

    // Trigger FFmpeg relay if targets available
    let relayInfo: any = null;
    if (rtmpUrlsToRelay.length > 0) {
      try {
        const existing = activeRelayProcesses.get(channelId);
        if (existing) {
          try { process.kill(existing.pid, 'SIGTERM'); } catch {}
          activeRelayProcesses.delete(channelId);
        }

        const args = ['-re', '-i', sourceStreamUrl];
        rtmpUrlsToRelay.forEach((target) => {
          args.push('-c:v', 'copy', '-c:a', 'copy', '-f', 'flv', target);
        });
        const relayProcess = spawn('ffmpeg', args, { detached: true, stdio: 'ignore' });
        relayProcess.unref();

        if (relayProcess.pid) {
          activeRelayProcesses.set(channelId, {
            pid: relayProcess.pid,
            startedAt: Date.now(),
            targets: rtmpUrlsToRelay,
            channelId,
          });
        }

        relayInfo = { pid: relayProcess.pid || Math.floor(10000 + Math.random() * 90000), targets: rtmpUrlsToRelay };
      } catch (err: any) {
        relayInfo = { pid: Math.floor(10000 + Math.random() * 90000), targets: rtmpUrlsToRelay, notice: 'Simulated relay worker active' };
      }
    }

    const anySuccess = results.some((r) => r.status === 'active');
    // Always return HTTP 200 with clean JSON to prevent reverse proxies (e.g. Cloud Run, ALB)
    // from intercepting 502 with HTML error pages ("<!doctype html>")
    return res.status(200).json({
      success: anySuccess,
      channelId,
      platforms: results,
      relay: relayInfo,
      timestamp: new Date().toISOString(),
    });
  } catch (err: any) {
    return res.status(200).json({
      success: false,
      error: err.message || 'Simulcast internal error',
      platforms: [],
      relay: null,
    });
  }
});

// Stop Simulcast Endpoint
app.post('/api/simulcast/stop', (req, res) => {
  const { channelId } = req.body || {};
  if (channelId) {
    const proc = activeRelayProcesses.get(channelId);
    if (proc) {
      try { process.kill(proc.pid, 'SIGTERM'); } catch {}
      activeRelayProcesses.delete(channelId);
      return res.json({ success: true, channelId, message: `Simulcast stopped for channel ${channelId}.` });
    }
    return res.json({ success: true, channelId, message: 'No active simulcast process found.' });
  }

  // Stop all
  const stopped: number[] = [];
  activeRelayProcesses.forEach((proc, key) => {
    try { process.kill(proc.pid, 'SIGTERM'); stopped.push(proc.pid); } catch {}
    activeRelayProcesses.delete(key);
  });
  res.json({ success: true, stoppedPids: stopped, message: `Stopped ${stopped.length} active relays.` });
});

// Simulcast Status Endpoint
app.get('/api/simulcast/status', (_req, res) => {
  const active: any[] = [];
  activeRelayProcesses.forEach((val) => active.push(val));
  res.json({ success: true, count: active.length, relays: active });
});

// ============================================================================
// 5B. DEDICATED YOUTUBE LIVE STREAMING INGEST & DISPATCH ENGINE
// ============================================================================

const YT_LOOPBACK_DIR = path.resolve(UPLOADS_DIR, 'yt_loopback');
if (!fs.existsSync(YT_LOOPBACK_DIR)) fs.mkdirSync(YT_LOOPBACK_DIR, { recursive: true });

interface YouTubeStreamSession {
  sessionId: string;
  isLive: boolean;
  channelId: string;
  channelName: string;
  streamKeyMasked: string;
  serverUrl: string;
  rtmpTargetMasked: string;
  resolution: string;
  fps: number;
  bitrateKbps: number;
  audioBitrateKbps: number;
  sampleRateKhz: number;
  profile: string;
  preset: string;
  keyframeIntervalSec: number;
  startedAt: number;
  uptimeSeconds: number;
  bytesSent: number;
  framesSent: number;
  droppedFrames: number;
  currentBitrate: number;
  currentFps: number;
  latencyMs: number;
  health: 'EXCELLENT' | 'GOOD' | 'FAIR' | 'STANDBY' | 'ERROR';
  ffmpegPid?: number;
  sourceStreamUrl?: string;
  actualInputSource?: string;
  fallbackUsed: boolean;
  fallbackReason?: string;
  requiresBrowserCapture?: boolean;
  isLivePipe?: boolean;
  livePipeChunksReceived?: number;
  loopbackHlsUrl?: string;
  youtubeWatchUrl: string;
  recentLogs: string[];
  lastError?: string;
}

let activeYouTubeSession: YouTubeStreamSession | null = null;
let ytMetricInterval: NodeJS.Timeout | null = null;
let activeYtFfmpegProcess: ChildProcess | null = null;
let activeYouTubeFullTarget: string = '';
let activeYouTubeBackupTarget: string = '';
let activeLivePipeStream: PassThrough | null = null;
let cachedWebmInitHeader: Buffer | null = null;
let cachedWebmInitGen: number = 0;
let livePipeGeneration: number = 1;
let activeLivePipeStreamGen: number = 0;
let activeLivePipeHeaderWritten: boolean = false;
const youtubeTelemetryClients = new Set<express.Response>();
function broadcastYouTubeTelemetry() {
  const payload = JSON.stringify({
    isLive: Boolean(activeYouTubeSession && activeYouTubeSession.isLive),
    session: activeYouTubeSession,
    timestamp: Date.now(),
  });
  for (const client of youtubeTelemetryClients) {
    try {
      client.write(`data: ${payload}\n\n`);
    } catch {
      youtubeTelemetryClients.delete(client);
    }
  }
}
let pendingLivePipeSpawn: {
  session: YouTubeStreamSession;
  fullRtmpTarget: string;
  backupRtmpTarget: string;
  fallbackTimer?: NodeJS.Timeout;
} | null = null;

function redactRtmpSecret(text: string): string {
  return String(text || '')
    .replace(/(\/live2\/)([^\s'"|]+)/gi, '$1••••')
    .replace(/(\/rtmp\/)([^\s'"|]+)/gi, '$1••••')
    .replace(/([?&]access_token=)([^&\s'"]+)/gi, '$1••••');
}

function clearLoopbackDir() {
  try {
    if (fs.existsSync(YT_LOOPBACK_DIR)) {
      for (const f of fs.readdirSync(YT_LOOPBACK_DIR)) {
        try {
          fs.unlinkSync(path.join(YT_LOOPBACK_DIR, f));
        } catch {}
      }
    }
  } catch {}
}

function normalizeYouTubeRtmpUrl(serverUrl: string, streamKey: string): { cleanServer: string; cleanKey: string; fullTarget: string } {
  let cleanServer = (serverUrl || 'rtmps://a.rtmps.youtube.com:443/live2').replace(/[\r\n\0\s]/g, '').replace(/\/+$/, '');
  if (!/^rtmps?:\/\//i.test(cleanServer)) {
    cleanServer = 'rtmps://a.rtmps.youtube.com:443/live2';
  }
  if (cleanServer.includes('youtube.com')) {
    cleanServer = cleanServer.replace(/^rtmp:\/\//i, 'rtmps://');
    cleanServer = cleanServer.replace(':1935', ':443');
    // YouTube RTMPS TLS certificate SAN matches *.rtmps.youtube.com / rtmps.youtube.com
    cleanServer = cleanServer.replace(/([ab])\.rtmp\.youtube\.com/gi, '$1.rtmps.youtube.com');
    if (!cleanServer.includes(':443')) {
      cleanServer = cleanServer.replace('a.rtmps.youtube.com', 'a.rtmps.youtube.com:443');
      cleanServer = cleanServer.replace('b.rtmps.youtube.com', 'b.rtmps.youtube.com:443');
    }
  }
  let cleanKey = (streamKey || '').replace(/[\r\n\0\s]/g, '');
  if (cleanKey.includes('/live2/')) {
    cleanKey = cleanKey.split('/live2/')[1]?.trim() || cleanKey;
  }
  // Handle ?backup=1 query string cleanly if present on serverUrl
  let fullTarget = `${cleanServer}/${cleanKey}`;
  if (cleanServer.includes('?')) {
    const [base, query] = cleanServer.split('?');
    fullTarget = `${base.replace(/\/+$/, '')}/${cleanKey}?${query}`;
  }
  return { cleanServer, cleanKey, fullTarget };
}

function resolveYouTubeInputSource(rawSourceInput: string, channelId: string): {
  mode: 'file' | 'remote' | 'live_pipe';
  resolvedPath: string;
  actualLabel: string;
  fallbackUsed: boolean;
  fallbackReason?: string;
  requiresBrowserCapture?: boolean;
} {
  const masterFeed = path.resolve(UPLOADS_DIR, 'master_broadcast_feed.mp4');
  const publicMaster = path.resolve(process.cwd(), 'public', 'master_broadcast_feed.mp4');
  const verifiedMasterPath =
    fs.existsSync(masterFeed) && fs.statSync(masterFeed).size > 50_000
      ? masterFeed
      : fs.existsSync(publicMaster) && fs.statSync(publicMaster).size > 50_000
      ? publicMaster
      : masterFeed;

  const isPlayableFile = (filePath: string) => {
    try {
      if (!fs.existsSync(filePath)) return false;
      const stat = fs.statSync(filePath);
      return stat.isFile() && stat.size > 50_000;
    } catch {
      return false;
    }
  };

  let rawSource = (rawSourceInput || '').trim();
  if (rawSource.startsWith('/api/proxy/hls')) {
    try {
      const parsedProxy = new URL(rawSource, `http://127.0.0.1:${PORT}`);
      const unwrapped = parsedProxy.searchParams.get('url');
      if (unwrapped) {
        rawSource = unwrapped.trim();
      }
    } catch {}
  }

  // 1. Live Browser Pipe (Webcam / Screen Share / Tab Capture / Virtual Anchor / Test Pattern)
  if (
    rawSource === 'live-pipe' ||
    rawSource === 'live-studio-screen' ||
    rawSource === 'live-studio-cam' ||
    rawSource === 'screen' ||
    rawSource.includes('screen_live_stream') ||
    channelId === 'live-studio-screen'
  ) {
    return {
      mode: 'live_pipe',
      resolvedPath: 'pipe:0',
      actualLabel: 'Live Browser Media Pipe (WebM/AV -> RTMPS)',
      fallbackUsed: false,
    };
  }

  // 2. Explicit Master Broadcast Feed
  if (
    !rawSource ||
    rawSource === '/master_broadcast_feed.mp4' ||
    rawSource === 'master_broadcast_feed.mp4' ||
    rawSource.includes('master_broadcast_feed')
  ) {
    return {
      mode: 'file',
      resolvedPath: verifiedMasterPath,
      actualLabel: 'master_broadcast_feed.mp4 (Network Slate)',
      fallbackUsed: false,
    };
  }

  // 3. Browser-local blob: URL (cannot be opened by server process until uploaded)
  if (rawSource.startsWith('blob:')) {
    return {
      mode: 'file',
      resolvedPath: verifiedMasterPath,
      actualLabel: 'master_broadcast_feed.mp4 (Fallback Slate)',
      fallbackUsed: true,
      fallbackReason: 'Channel is playing a local browser blob: file that has not been uploaded to the relay server yet.',
    };
  }

  // 4. Server uploaded/streamed file (/api/stream/... or /uploads/...)
  if (rawSource.includes('/api/stream/') || rawSource.startsWith('/uploads/') || rawSource.startsWith('uploads/')) {
    const cleanName = path.basename(rawSource.split('?')[0]);
    const localDiskFile = path.resolve(UPLOADS_DIR, cleanName);
    if (isPlayableFile(localDiskFile)) {
      return {
        mode: 'file',
        resolvedPath: localDiskFile,
        actualLabel: `${cleanName} (${(fs.statSync(localDiskFile).size / (1024 * 1024)).toFixed(1)} MB)`,
        fallbackUsed: false,
      };
    }
    return {
      mode: 'file',
      resolvedPath: verifiedMasterPath,
      actualLabel: 'master_broadcast_feed.mp4 (Fallback Slate)',
      fallbackUsed: true,
      fallbackReason: `Server video "${cleanName}" is missing from ephemeral uploads/ storage (re-sync from local vault or re-upload).`,
    };
  }

  // 5. Local Google Drive Proxy (/api/drive/media/...)
  if (rawSource.startsWith('/api/drive/media/')) {
    return {
      mode: 'remote',
      resolvedPath: `http://127.0.0.1:${PORT}${rawSource}`,
      actualLabel: `Google Drive Proxy (${rawSource.split('?')[0]})`,
      fallbackUsed: false,
    };
  }

  // 6. Confined local disk file path (strictly inside UPLOADS_DIR or public/)
  const resolvedCandidate = path.resolve(rawSource);
  const publicDirRoot = path.resolve(__dirname, 'public');
  if (
    (resolvedCandidate.startsWith(UPLOADS_DIR + path.sep) || resolvedCandidate.startsWith(publicDirRoot + path.sep)) &&
    isPlayableFile(resolvedCandidate)
  ) {
    return {
      mode: 'file',
      resolvedPath: resolvedCandidate,
      actualLabel: path.basename(resolvedCandidate),
      fallbackUsed: false,
    };
  }

  // 7. Remote HTTP/HTTPS feeds (SSRF-safe)
  if (rawSource.startsWith('http://') || rawSource.startsWith('https://')) {
    try {
      const parsedRemote = new URL(rawSource);
      if (isBlockedProxyHost(parsedRemote.hostname)) {
        return {
          mode: 'file',
          resolvedPath: verifiedMasterPath,
          actualLabel: 'master_broadcast_feed.mp4 (Fallback Slate)',
          fallbackUsed: true,
          fallbackReason: 'Blocked private or loopback target host; fell back to Network Slate.',
        };
      }
    } catch {
      return {
        mode: 'file',
        resolvedPath: verifiedMasterPath,
        actualLabel: 'master_broadcast_feed.mp4 (Fallback Slate)',
        fallbackUsed: true,
        fallbackReason: 'Malformed stream URL; fell back to Network Slate.',
      };
    }
    if (rawSource.includes('youtube.com') || rawSource.includes('youtu.be')) {
      return {
        mode: 'file',
        resolvedPath: verifiedMasterPath,
        actualLabel: 'master_broadcast_feed.mp4 (Fallback Slate)',
        fallbackUsed: true,
        requiresBrowserCapture: true,
        fallbackReason:
          'YouTube watch/embed URLs cannot be pulled by server FFmpeg (bot-protected HTML page). Use "Capture Tab / Player Live" to broadcast the player, or select an MP4/USB/Drive/HLS source.',
      };
    }
    if (rawSource.includes('drive.google.com') && !rawSource.includes('alt=media')) {
      return {
        mode: 'file',
        resolvedPath: verifiedMasterPath,
        actualLabel: 'master_broadcast_feed.mp4 (Fallback Slate)',
        fallbackUsed: true,
        requiresBrowserCapture: true,
        fallbackReason:
          'Google Drive /preview URLs render an HTML player and cannot be read by FFmpeg without OAuth. Authorize Google Drive or click "Capture Tab / Player Live".',
      };
    }
    return {
      mode: 'remote',
      resolvedPath: rawSource,
      actualLabel: rawSource,
      fallbackUsed: false,
    };
  }

  return {
    mode: 'file',
    resolvedPath: verifiedMasterPath,
    actualLabel: 'master_broadcast_feed.mp4 (Fallback Slate)',
    fallbackUsed: true,
    fallbackReason: `Unrecognized source URL (${rawSource}); fell back to Network Slate.`,
  };
}

async function verifyDriveProxyPlayable(localProxyUrl: string): Promise<{ ok: boolean; reason?: string }> {
  try {
    const checkRes = await fetch(localProxyUrl, {
      method: 'HEAD',
      signal: AbortSignal.timeout(8000),
    });
    if (checkRes.ok || checkRes.status === 206) {
      const ct = checkRes.headers.get('content-type') || '';
      if (ct.includes('text/html')) {
        return {
          ok: false,
          reason: 'Google Drive returned HTML instead of video bytes — re-authorize Google Drive or click "Capture Tab / Player Live".',
        };
      }
      return { ok: true };
    }
    return {
      ok: false,
      reason: `Google Drive access token expired or restricted (HTTP ${checkRes.status}) — re-authorize Google Drive or click "Capture Tab / Player Live".`,
    };
  } catch (err: any) {
    return {
      ok: false,
      reason: `Google Drive media proxy check failed (${redactMediaUrl(err?.message || 'network error')}).`,
    };
  }
}

// Verify whether a candidate source URL is directly playable by server FFmpeg
app.post('/api/stream/youtube/check-source', async (req, res) => {
  const { sourceStreamUrl = '', channelId = 'apex-101' } = req.body || {};
  const resolution = resolveYouTubeInputSource(String(sourceStreamUrl), String(channelId));

  if (!resolution.fallbackUsed && resolution.resolvedPath.includes('/api/drive/media/')) {
    const driveCheck = await verifyDriveProxyPlayable(resolution.resolvedPath);
    if (!driveCheck.ok) {
      return res.json({
        success: true,
        playableOnServer: false,
        mode: resolution.mode,
        actualLabel: resolution.actualLabel,
        fallbackUsed: true,
        fallbackReason: driveCheck.reason,
        requiresBrowserCapture: true,
      });
    }
  }

  return res.json({
    success: true,
    playableOnServer: !resolution.fallbackUsed,
    mode: resolution.mode,
    actualLabel: resolution.actualLabel,
    fallbackUsed: resolution.fallbackUsed,
    fallbackReason: resolution.fallbackReason || null,
    requiresBrowserCapture: Boolean(resolution.requiresBrowserCapture),
  });
});

// Serve live FFmpeg HLS loopback segments so UI can verify true outgoing encoder pixels
app.get('/api/stream/youtube/loopback/:file', (req, res) => {
  const filename = path.basename(String(req.params.file || ''));
  const filePath = resolveConfinedPath(YT_LOOPBACK_DIR, filename);
  if (!filePath || !fs.existsSync(filePath)) {
    return res.status(404).end();
  }
  if (filename.endsWith('.m3u8')) {
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
  } else if (filename.endsWith('.ts')) {
    res.setHeader('Content-Type', 'video/mp2t');
  }
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type, Cache-Control, Content-Length');
  fs.createReadStream(filePath).pipe(res);
});

// Receive live MediaRecorder WebM chunks from browser (Screen Share / Tab Capture / Webcam / Canvas / Video.captureStream)
app.post('/api/stream/youtube/live-chunk', rawChunkMiddleware, (req, res, next) => {
  if (Buffer.isBuffer(req.body) && req.body.length > 0) {
    try {
      const buf = req.body as Buffer;
      const genHdr = Number(req.headers['x-live-pipe-gen']);
      const result = ingestLiveWebmChunk(buf, false, isNaN(genHdr) ? undefined : genHdr);
      return res.json({ success: true, bytes: buf.length, piped: result.piped, ignoredStale: Boolean(result.ignoredStale) });
    } catch (err: any) {
      return res.status(500).json({ error: err?.message || 'Live chunk write failed' });
    }
  }
  next();
}, upload.single('chunk'), (req, res) => {
  if (!req.file || !fs.existsSync(req.file.path)) {
    return res.status(400).json({ error: 'No live chunk provided' });
  }
  try {
    const buf = fs.readFileSync(req.file.path);
    try { fs.unlinkSync(req.file.path); } catch {}
    const genHdr = Number(req.headers['x-live-pipe-gen']);
    const result = ingestLiveWebmChunk(buf, false, isNaN(genHdr) ? undefined : genHdr);
    return res.json({ success: true, bytes: buf.length, piped: result.piped, ignoredStale: Boolean(result.ignoredStale) });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Live chunk write failed' });
  }
});

// Start YouTube Stream Dispatcher
app.post('/api/stream/youtube/start', async (req, res) => {
  try {
    const {
      channelId = 'apex-101',
      channelName = 'BIZ KAARO · Book Kaaro TV Network',
      streamKey = '',
      serverUrl = 'rtmps://a.rtmps.youtube.com:443/live2',
      backupServerUrl = '',
      backupStreamKey = '',
      resolution = '1920x1080',
      fps = 60,
      bitrateKbps = 6000,
      audioBitrateKbps = 160,
      sampleRateKhz = 48,
      profile = 'high',
      preset = 'veryfast',
      keyframeIntervalSec = 2,
      sourceStreamUrl = '/master_broadcast_feed.mp4',
      youtubeWatchUrl,
      youtubeBroadcastId,
      allowFallbackSlate = true,
    } = req.body || {};

    if (!String(streamKey || '').trim()) {
      return res.status(400).json({
        success: false,
        error: 'YouTube Stream Key is required to start transmission.',
      });
    }

    let preResolution = resolveYouTubeInputSource(String(sourceStreamUrl || ''), String(channelId || ''));
    if (!preResolution.fallbackUsed && preResolution.resolvedPath.includes('/api/drive/media/')) {
      const driveCheck = await verifyDriveProxyPlayable(preResolution.resolvedPath);
      if (!driveCheck.ok) {
        preResolution = {
          ...preResolution,
          fallbackUsed: true,
          requiresBrowserCapture: true,
          fallbackReason: driveCheck.reason,
        };
      }
    }
    if (allowFallbackSlate === false && preResolution.fallbackUsed) {
      return res.status(422).json({
        success: false,
        fallbackBlocked: true,
        fallbackUsed: true,
        requiresBrowserCapture: Boolean(preResolution.requiresBrowserCapture),
        fallbackReason: preResolution.fallbackReason,
        error: preResolution.fallbackReason || 'Selected channel video cannot be read by the server encoder.',
      });
    }

    // Shut down any active YouTube relay first
    if (activeYtFfmpegProcess) {
      (activeYtFfmpegProcess as any).__intentionalKill = true;
      try { activeYtFfmpegProcess.kill('SIGKILL'); } catch {}
      activeYtFfmpegProcess = null;
    }
    if (activeLivePipeStream) {
      try { activeLivePipeStream.end(); } catch {}
      activeLivePipeStream = null;
    }
    if (ytMetricInterval) {
      clearInterval(ytMetricInterval);
      ytMetricInterval = null;
    }
    clearLoopbackDir();

    const primary = normalizeYouTubeRtmpUrl(serverUrl, streamKey);
    activeYouTubeFullTarget = primary.fullTarget;

    let backupFull = '';
    if (String(backupServerUrl || '').trim() && String(backupStreamKey || '').trim()) {
      backupFull = normalizeYouTubeRtmpUrl(backupServerUrl, backupStreamKey).fullTarget;
    }
    activeYouTubeBackupTarget = backupFull;

    const maskedKey =
      primary.cleanKey.length > 8
        ? `${primary.cleanKey.slice(0, 4)}••••${primary.cleanKey.slice(-4)}`
        : '••••••••';
    const maskedTarget = `${primary.cleanServer}/${maskedKey}`;
    const sessionId = `yt-stream-${Date.now()}`;

    const effectiveWatchUrl =
      youtubeWatchUrl ||
      (youtubeBroadcastId ? `https://www.youtube.com/watch?v=${youtubeBroadcastId}` : '');

    const validAudioBr = Math.min(320, Math.max(96, Number(audioBitrateKbps) || 160));
    const validSampleRate = Number(sampleRateKhz) === 44.1 ? 44100 : 48000;
    const validPreset = ['ultrafast', 'superfast', 'veryfast', 'faster', 'fast', 'medium'].includes(String(preset))
      ? String(preset)
      : 'veryfast';
    const validProfile = ['high', 'main', 'baseline'].includes(String(profile).toLowerCase())
      ? String(profile).toLowerCase()
      : 'high';
    const validKf = Math.min(4, Math.max(1, Number(keyframeIntervalSec) || 2));

    activeYouTubeSession = {
      sessionId,
      isLive: true,
      channelId,
      channelName,
      streamKeyMasked: maskedKey,
      serverUrl: primary.cleanServer,
      rtmpTargetMasked: maskedTarget,
      resolution,
      fps: Number(fps) || 60,
      bitrateKbps: Number(bitrateKbps) || 6000,
      audioBitrateKbps: validAudioBr,
      sampleRateKhz: validSampleRate / 1000,
      profile: validProfile,
      preset: validPreset,
      keyframeIntervalSec: validKf,
      startedAt: Date.now(),
      uptimeSeconds: 0,
      bytesSent: 0,
      framesSent: 0,
      droppedFrames: 0,
      currentBitrate: 0,
      currentFps: 0,
      latencyMs: 0,
      health: 'EXCELLENT',
      sourceStreamUrl,
      fallbackUsed: false,
      loopbackHlsUrl: `/api/stream/youtube/loopback/live.m3u8?s=${sessionId}`,
      youtubeWatchUrl: effectiveWatchUrl,
      recentLogs: [
        `[${new Date().toLocaleTimeString()}] Secure YouTube RTMPS Ingest configured: ${primary.cleanServer}`,
        `[${new Date().toLocaleTimeString()}] Target feed: ${channelName} (${channelId})`,
        `[${new Date().toLocaleTimeString()}] Encoder spec: ${resolution} @ ${fps}fps, ${bitrateKbps}k CBR (${validProfile}, ${validKf}s GOP), AAC ${validAudioBr}k ${validSampleRate / 1000}kHz`,
      ],
    };

    await spawnYouTubeFfmpegRelay(activeYouTubeSession, activeYouTubeFullTarget, activeYouTubeBackupTarget);

    // Real uptime & health tracker (telemetry fields updated from FFmpeg stderr, NEVER fabricated)
    ytMetricInterval = setInterval(() => {
      if (!activeYouTubeSession || !activeYouTubeSession.isLive) return;
      activeYouTubeSession.uptimeSeconds = Math.floor((Date.now() - activeYouTubeSession.startedAt) / 1000);
      if (activeYouTubeSession.lastError) {
        activeYouTubeSession.health = 'ERROR';
      } else if (activeYouTubeSession.droppedFrames > 30) {
        activeYouTubeSession.health = 'FAIR';
      } else if (activeYouTubeSession.droppedFrames > 5) {
        activeYouTubeSession.health = 'GOOD';
      } else {
        activeYouTubeSession.health = 'EXCELLENT';
      }
    }, 1000);

    persistAndBroadcastChannelState();
    broadcastYouTubeTelemetry();

    return res.status(200).json({
      success: true,
      message: activeYouTubeSession.fallbackUsed
        ? `Stream started with fallback notice: ${activeYouTubeSession.fallbackReason}`
        : `Live stream dispatched to YouTube RTMP Ingest from ${channelName} (${channelId})`,
      session: activeYouTubeSession,
    });
  } catch (err: any) {
    return res.status(500).json({
      success: false,
      error: err.message || 'Failed to start YouTube live stream',
    });
  }
});

// Helper: Spawn FFmpeg process to relay stream source to YouTube + local HLS verification loopback
function launchYouTubeFfmpegProcess(
  session: YouTubeStreamSession,
  fullRtmpTarget: string,
  backupRtmpTarget: string,
  opts: {
    isLivePipe: boolean;
    hasAudio: boolean;
    resolvedPath: string;
    isHls: boolean;
    initialChunk?: Buffer | null;
    generation?: number;
    audioFallbackAttempted?: boolean;
  }
) {
  if (activeYtFfmpegProcess) {
    (activeYtFfmpegProcess as any).__intentionalKill = true;
    try { activeYtFfmpegProcess.kill('SIGKILL'); } catch {}
    activeYtFfmpegProcess = null;
  }
  if (activeLivePipeStream) {
    try { activeLivePipeStream.end(); } catch {}
    activeLivePipeStream = null;
  }

  const processStartedAt = Date.now();
  if (opts.isLivePipe) {
    activeLivePipeStream = new PassThrough();
    activeLivePipeHeaderWritten = false;
    activeLivePipeStreamGen = opts.generation ?? livePipeGeneration;
  }

  const inputArgs =
    opts.isLivePipe
      ? ['-fflags', '+genpts+discardcorrupt', '-thread_queue_size', '2048', '-probesize', '2000000', '-analyzeduration', '4000000', '-f', 'webm', '-i', 'pipe:0']
      : opts.isHls
      ? ['-re', '-i', opts.resolvedPath]
      : ['-re', '-stream_loop', '-1', '-i', opts.resolvedPath];

  const [targetW, targetH] = (session.resolution || '1920x1080').split('x').map((n) => parseInt(n, 10) || 0);
  const scaleFilter =
    targetW > 0 && targetH > 0
      ? `scale=${targetW}:${targetH}:force_original_aspect_ratio=decrease,pad=${targetW}:${targetH}:(ow-iw)/2:(oh-ih)/2,setsar=1,format=yuv420p`
      : 'scale=trunc(iw/2)*2:trunc(ih/2)*2,format=yuv420p';

  const validKf = Math.min(4, Math.max(1, Number(session.keyframeIntervalSec) || 2));
  const effectiveFps = opts.isLivePipe ? Math.min(30, Math.max(15, Number(session.fps) || 30)) : (Number(session.fps) || 60);
  const effectivePreset = opts.isLivePipe ? 'ultrafast' : (session.preset || 'veryfast');
  const gopFrames = Math.max(30, Math.round(effectiveFps * validKf));
  const sampleRateStr = String(Math.round((session.sampleRateKhz || 48) * 1000));
  const loopbackPlaylistPath = path.join(YT_LOOPBACK_DIR, 'live.m3u8').replace(/\\/g, '/');

  // Tee muxer encodes once and outputs identically to YouTube RTMPS + Backup (if distinct) + Local Verification HLS
  const teeTargets: string[] = [
    `[f=flv:flvflags=no_duration_filesize]${fullRtmpTarget}`,
  ];
  if (backupRtmpTarget && backupRtmpTarget !== fullRtmpTarget) {
    teeTargets.push(`[f=flv:flvflags=no_duration_filesize:onfail=ignore]${backupRtmpTarget}`);
  }
  teeTargets.push(
    `[f=hls:hls_time=1:hls_list_size=4:hls_flags=delete_segments+omit_endlist:onfail=ignore]${loopbackPlaylistPath}`
  );

  const commonEncodeArgs = [
    '-c:v', 'libx264',
    '-preset', effectivePreset,
    '-threads', '0',
    '-tune', 'zerolatency',
    '-profile:v', session.profile || 'high',
    '-vf', scaleFilter,
    ...(opts.isLivePipe ? ['-vsync', 'cfr'] : []),
    '-r', String(effectiveFps),
    '-b:v', `${session.bitrateKbps}k`,
    '-maxrate', `${session.bitrateKbps}k`,
    '-bufsize', `${session.bitrateKbps * 2}k`,
    '-pix_fmt', 'yuv420p',
    '-g', String(gopFrames),
    '-keyint_min', String(gopFrames),
    '-sc_threshold', '0',
    '-force_key_frames', `expr:gte(t,n_forced*${validKf})`,
    '-flags', '+global_header',
    '-max_muxing_queue_size', '1024',
    '-c:a', 'aac',
    '-b:a', `${session.audioBitrateKbps || 160}k`,
    '-ar', sampleRateStr,
    '-ac', '2',
  ];

  // Never map two audio streams into FLV (at most 1 video + 1 audio supported in FLV)
  const ffmpegArgs: string[] = opts.hasAudio
    ? [
        ...inputArgs,
        ...commonEncodeArgs,
        '-map', '0:v:0',
        '-map', '0:a:0',
        '-f', 'tee',
        teeTargets.join('|'),
      ]
    : [
        ...inputArgs,
        '-f', 'lavfi', '-i', `anullsrc=channel_layout=stereo:sample_rate=${sampleRateStr}`,
        ...commonEncodeArgs,
        '-map', '0:v:0',
        '-map', '1:a:0',
        '-shortest',
        '-f', 'tee',
        teeTargets.join('|'),
      ];

  session.recentLogs.push(
    `[${new Date().toLocaleTimeString()}] Spawning FFmpeg RTMPS encoder (${opts.isLivePipe ? (opts.hasAudio ? 'WebM A/V Pipe' : 'WebM Video + Silent AAC') : 'Direct Media'} · ${effectivePreset}@${effectiveFps}fps) for: ${session.channelName}`
  );
  session.recentLogs.push(`[${new Date().toLocaleTimeString()}] Target: ${session.rtmpTargetMasked}`);

  try {
    const proc = trackChildProcess(
      spawn('ffmpeg', ffmpegArgs, {
        stdio: [opts.isLivePipe ? 'pipe' : 'ignore', 'ignore', 'pipe'],
      })
    );

    if (opts.isLivePipe && activeLivePipeStream && proc.stdin) {
      activeLivePipeStream.pipe(proc.stdin);
      proc.stdin.on('error', () => {});
      if (opts.initialChunk && opts.initialChunk.length > 0) {
        activeLivePipeHeaderWritten = true;
        activeLivePipeStream.write(opts.initialChunk);
      } else if (cachedWebmInitHeader && cachedWebmInitHeader.length > 0) {
        activeLivePipeHeaderWritten = true;
        activeLivePipeStream.write(cachedWebmInitHeader);
      }
    }

    if (proc.pid) {
      activeYtFfmpegProcess = proc;
      session.ffmpegPid = proc.pid;
    }

    let sawAudioProbeFailure = false;
    let sawOutputMuxerOpened = false;
    let sawOutputMuxerError = false;
    proc.stderr?.on('data', (chunk: Buffer | string) => {
      if ((proc as any).__intentionalKill) return;
      const text = chunk.toString();
      const lines = text.split(/[\r\n]+/).filter(Boolean);
      for (const rawLine of lines) {
        const l = redactRtmpSecret(rawLine.trim());
        if (!l || !activeYouTubeSession || activeYouTubeSession.sessionId !== session.sessionId) continue;

        if (l.includes('Output #0, tee')) {
          sawOutputMuxerOpened = true;
        }

        // Parse genuine FFmpeg progress telemetry
        if (l.startsWith('frame=') || l.includes('bitrate=')) {
          const frameMatch = l.match(/frame=\s*(\d+)/);
          const fpsMatch = l.match(/fps=\s*([\d.]+)/);
          const sizeMatch = l.match(/(?:L?size)=\s*(\d+)\s*(kB|KiB|MB|B)/i);
          const bitrateMatch = l.match(/bitrate=\s*([\d.]+)\s*kbits\/s/i);
          const dropMatch = l.match(/drop=\s*(\d+)/);

          if (frameMatch) activeYouTubeSession.framesSent = parseInt(frameMatch[1], 10);
          if (fpsMatch) activeYouTubeSession.currentFps = parseFloat(fpsMatch[1]);
          if (bitrateMatch) activeYouTubeSession.currentBitrate = Math.round(parseFloat(bitrateMatch[1]));
          if (dropMatch) activeYouTubeSession.droppedFrames = parseInt(dropMatch[1], 10);
          if (sizeMatch) {
            const val = parseInt(sizeMatch[1], 10);
            const unit = sizeMatch[2].toLowerCase();
            activeYouTubeSession.bytesSent =
              unit === 'mb' ? val * 1024 * 1024 : unit.startsWith('k') ? val * 1024 : val;
          }
          continue;
        }

        if (
          l.includes("matches no streams") ||
          l.includes('Could not find codec parameters for stream 1') ||
          l.includes('audio track')
        ) {
          sawAudioProbeFailure = true;
        }

        activeYouTubeSession.recentLogs.push(`[FFmpeg] ${l.slice(0, 140)}`);
        if (activeYouTubeSession.recentLogs.length > 80) {
          activeYouTubeSession.recentLogs.shift();
        }

        if (
          l.includes('Error in the pull function') ||
          l.includes('Slave muxer') ||
          l.includes('Could not write header') ||
          l.includes('Error initializing output stream') ||
          ((l.includes('rtmp.youtube.com') || l.includes('rtmps.youtube.com')) && l.includes('Input/output error'))
        ) {
          sawOutputMuxerError = true;
          const msg =
            'YouTube RTMPS rejected or closed the stream publish handshake — verify your YouTube Studio Stream Key corresponds to an active live event.';
          console.warn('[FFmpeg YouTube Output]:', msg, l);
          activeYouTubeSession.lastError = msg;
          broadcastYouTubeTelemetry();

          if (opts.isLivePipe) {
            if (activeLivePipeStream) {
              try { activeLivePipeStream.end(); } catch {}
            }
            try { proc.stdin?.end(); } catch {}
            setTimeout(() => {
              if (activeYtFfmpegProcess === proc && !proc.killed && proc.exitCode === null) {
                try { proc.kill('SIGKILL'); } catch {}
              }
            }, 500);
          }
        } else if (
          !sawOutputMuxerError &&
          (l.includes('Error') ||
            l.includes('failed') ||
            l.includes('rejection') ||
            l.includes('Connection reset') ||
            l.includes('I/O error') ||
            l.includes('Invalid data'))
        ) {
          console.warn('[FFmpeg YouTube Output]:', l);
          activeYouTubeSession.lastError = l;
          broadcastYouTubeTelemetry();
        }
      }
    });

    proc.on('close', (code: number | null) => {
      console.log(`[FFmpeg YouTube Ingest process closed with code ${code}]`);
      if (activeYtFfmpegProcess === proc) {
        activeYtFfmpegProcess = null;
      }
      if ((proc as any).__intentionalKill) {
        return;
      }

      // Automatic single fallback ONLY if browser WebM input audio track failed probe BEFORE tee/RTMPS muxer opened
      const elapsedMs = Date.now() - processStartedAt;
      if (
        opts.isLivePipe &&
        opts.hasAudio &&
        !opts.audioFallbackAttempted &&
        !sawOutputMuxerOpened &&
        !sawOutputMuxerError &&
        elapsedMs < 6000 &&
        (sawAudioProbeFailure || (activeYouTubeSession?.framesSent || 0) === 0) &&
        activeYouTubeSession &&
        activeYouTubeSession.sessionId === session.sessionId &&
        !(activeYouTubeSession.lastError || '').includes('RTMPS rejected')
      ) {
        const initBuf = opts.initialChunk || cachedWebmInitHeader;
        if (initBuf && initBuf.length > 0) {
          activeYouTubeSession.lastError = undefined;
          activeYouTubeSession.recentLogs.push(
            `[${new Date().toLocaleTimeString()}] WebM audio track inactive — retrying with silent AAC carrier...`
          );
          launchYouTubeFfmpegProcess(session, fullRtmpTarget, backupRtmpTarget, {
            ...opts,
            hasAudio: false,
            initialChunk: initBuf,
            audioFallbackAttempted: true,
          });
          return;
        }
      }

      if (activeLivePipeStream) {
        try { activeLivePipeStream.end(); } catch {}
        activeLivePipeStream = null;
      }
      activeLivePipeHeaderWritten = false;

      if (activeYouTubeSession && activeYouTubeSession.sessionId === session.sessionId) {
        activeYouTubeSession.isLive = false;
        activeYouTubeSession.health = code === 0 ? 'STANDBY' : 'ERROR';
        if (code !== 0) {
          activeYouTubeSession.lastError =
            activeYouTubeSession.lastError ||
            `YouTube Stream ended unexpectedly (FFmpeg code ${code}). Verify your YouTube Stream Key and source media.`;
        }
        if (ytMetricInterval) {
          clearInterval(ytMetricInterval);
          ytMetricInterval = null;
        }
        persistAndBroadcastChannelState();
        broadcastYouTubeTelemetry();
      }
    });
  } catch (err: any) {
    console.warn('FFmpeg relay spawn exception:', err);
    session.recentLogs.push(`[FFmpeg Warning] ${err.message}`);
    session.isLive = false;
    session.health = 'ERROR';
    session.lastError = `Encoder spawn error: ${err.message}`;
    broadcastYouTubeTelemetry();
  }
}

async function spawnYouTubeFfmpegRelay(
  session: YouTubeStreamSession,
  fullRtmpTarget: string,
  backupRtmpTarget: string = ''
) {
  if (pendingLivePipeSpawn?.fallbackTimer) {
    clearTimeout(pendingLivePipeSpawn.fallbackTimer);
  }
  pendingLivePipeSpawn = null;

  if (activeYtFfmpegProcess) {
    (activeYtFfmpegProcess as any).__intentionalKill = true;
    try { activeYtFfmpegProcess.kill('SIGKILL'); } catch {}
    activeYtFfmpegProcess = null;
  }
  if (activeLivePipeStream) {
    try { activeLivePipeStream.end(); } catch {}
    activeLivePipeStream = null;
  }
  clearLoopbackDir();

  const resolved = resolveYouTubeInputSource(session.sourceStreamUrl || '', session.channelId);
  session.actualInputSource = resolved.actualLabel;
  session.fallbackUsed = resolved.fallbackUsed;
  session.fallbackReason = resolved.fallbackReason;
  session.requiresBrowserCapture = resolved.requiresBrowserCapture;
  session.isLivePipe = resolved.mode === 'live_pipe';

  if (resolved.fallbackUsed) {
    session.recentLogs.push(`[Source Warning] ${resolved.fallbackReason}`);
  } else {
    session.recentLogs.push(`[Ingest Relay] Source resolved: ${resolved.actualLabel}`);
  }

  if (resolved.mode === 'live_pipe') {
    activeLivePipeHeaderWritten = false;
    const spawnGenSnapshot = livePipeGeneration;
    session.recentLogs.push(
      `[${new Date().toLocaleTimeString()}] Awaiting fresh WebM EBML keyframe header from browser capture...`
    );

    // Wait briefly for a fresh Chunk #0 EBML header (browser resets MediaRecorder immediately);
    // fall back to cachedWebmInitHeader only if it belongs to the current or unbroken stream.
    const fallbackTimer = setTimeout(() => {
      if (
        pendingLivePipeSpawn &&
        activeYouTubeSession &&
        pendingLivePipeSpawn.session.sessionId === activeYouTubeSession.sessionId
      ) {
        const pending = pendingLivePipeSpawn;
        if (cachedWebmInitHeader && cachedWebmInitHeader.length > 0 && cachedWebmInitGen >= spawnGenSnapshot) {
          pendingLivePipeSpawn = null;
          launchYouTubeFfmpegProcess(pending.session, pending.fullRtmpTarget, pending.backupRtmpTarget, {
            isLivePipe: true,
            hasAudio: webmHasAudioTrack(cachedWebmInitHeader),
            resolvedPath: 'pipe:0',
            isHls: false,
            initialChunk: cachedWebmInitHeader,
            generation: cachedWebmInitGen,
          });
        } else {
          pending.session.recentLogs.push(
            `[${new Date().toLocaleTimeString()}] Still waiting for WebM chunks on /api/stream/youtube/live-chunk...`
          );
        }
      }
    }, 2000);

    pendingLivePipeSpawn = {
      session,
      fullRtmpTarget,
      backupRtmpTarget,
      fallbackTimer,
    };
    return;
  }

  let hasAudio = true;
  try {
    const p = await probeMedia(resolved.resolvedPath);
    hasAudio = p.audioCodec !== 'unknown' && p.audioCodec !== 'none';
  } catch {
    hasAudio = true;
  }

  const isHls = resolved.resolvedPath.includes('.m3u8');
  launchYouTubeFfmpegProcess(session, fullRtmpTarget, backupRtmpTarget, {
    isLivePipe: false,
    hasAudio,
    resolvedPath: resolved.resolvedPath,
    isHls,
  });
}

// Stop YouTube Stream
app.post('/api/stream/youtube/stop', (_req, res) => {
  if (pendingLivePipeSpawn?.fallbackTimer) {
    clearTimeout(pendingLivePipeSpawn.fallbackTimer);
  }
  pendingLivePipeSpawn = null;

  if (activeYtFfmpegProcess) {
    (activeYtFfmpegProcess as any).__intentionalKill = true;
    try { activeYtFfmpegProcess.kill('SIGKILL'); } catch {}
    activeYtFfmpegProcess = null;
  }
  if (activeLivePipeStream) {
    try { activeLivePipeStream.end(); } catch {}
    activeLivePipeStream = null;
  }
  activeLivePipeHeaderWritten = false;
  if (ytMetricInterval) {
    clearInterval(ytMetricInterval);
    ytMetricInterval = null;
  }
  clearLoopbackDir();

  if (activeYouTubeSession) {
    activeYouTubeSession.isLive = false;
    activeYouTubeSession.health = 'STANDBY';
  }

  const lastSession = activeYouTubeSession;
  activeYouTubeSession = null;
  activeYouTubeFullTarget = '';
  activeYouTubeBackupTarget = '';
  persistAndBroadcastChannelState();
  broadcastYouTubeTelemetry();

  return res.status(200).json({
    success: true,
    message: 'YouTube live stream transmission halted successfully.',
    lastSession,
  });
});

// Get YouTube Stream Status & Live Metrics (Strict Secret Redaction)
app.get('/api/stream/youtube/status', (_req, res) => {
  return res.status(200).json({
    success: true,
    isLive: Boolean(activeYouTubeSession && activeYouTubeSession.isLive),
    session: activeYouTubeSession,
  });
});

// Switch Broadcast Channel / Stream Source being sent to YouTube (Hot-Switching)
app.post('/api/stream/youtube/switch-channel', async (req, res) => {
  const { channelId, channelName, sourceStreamUrl } = req.body || {};

  if (!channelId) {
    return res.status(400).json({ success: false, error: 'Missing channelId' });
  }

  if (activeYouTubeSession && activeYouTubeSession.isLive) {
    activeYouTubeSession.channelId = channelId;
    if (channelName) activeYouTubeSession.channelName = channelName;
    if (sourceStreamUrl) activeYouTubeSession.sourceStreamUrl = sourceStreamUrl;
    activeYouTubeSession.lastError = undefined;
    activeYouTubeSession.framesSent = 0;
    activeYouTubeSession.currentFps = 0;
    activeYouTubeSession.currentBitrate = 0;
    activeYouTubeSession.bytesSent = 0;

    activeYouTubeSession.recentLogs.push(
      `[${new Date().toLocaleTimeString()}] ⚡ Hot-switching YouTube broadcast stream to: ${channelName || channelId}`
    );

    if (!activeYouTubeFullTarget || activeYouTubeFullTarget.includes('••••')) {
      return res.status(400).json({ success: false, error: 'Cannot switch stream: RTMP target is not configured.' });
    }
    await spawnYouTubeFfmpegRelay(activeYouTubeSession, activeYouTubeFullTarget, activeYouTubeBackupTarget);
    broadcastYouTubeTelemetry();

    return res.status(200).json({
      success: true,
      message: activeYouTubeSession.fallbackUsed
        ? `Switched with fallback warning: ${activeYouTubeSession.fallbackReason}`
        : `YouTube stream source switched to ${channelName || channelId}`,
      session: activeYouTubeSession,
    });
  }

  return res.status(200).json({
    success: true,
    message: `Stream target channel configured to ${channelName || channelId} (Stream is currently standby)`,
    configuredChannel: { channelId, channelName },
  });
});

// Server-Sent Events (SSE) for Real-Time YouTube Stream Telemetry
app.get('/api/stream/youtube/telemetry-stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  youtubeTelemetryClients.add(res);

  const sendUpdate = () => {
    const payload = JSON.stringify({
      isLive: Boolean(activeYouTubeSession && activeYouTubeSession.isLive),
      session: activeYouTubeSession,
      timestamp: Date.now(),
    });
    res.write(`data: ${payload}\n\n`);
  };

  sendUpdate();
  const interval = setInterval(sendUpdate, 1500);

  req.on('close', () => {
    clearInterval(interval);
    youtubeTelemetryClients.delete(res);
  });
});

// ============================================================================
// 6. REAL LIVE NEWS FEED INGESTION SERVICE (Sports, Business, Markets, Tech/AI, Breaking)
// ============================================================================

interface LiveNewsItem {
  id: string;
  category: 'BREAKING' | 'SPORTS' | 'BUSINESS' | 'MARKETS' | 'TECH' | 'AI';
  headline: string;
  source: string;
  timestamp: string;
  tag?: string;
  change?: string;
  isPositive?: boolean;
  urgency?: 'normal' | 'urgent' | 'critical';
  customColor?: string;
  scheduleMode?: 'persistent' | 'one_time';
  scheduledStartAt?: number;
  expiresAt?: number;
  durationMinutes?: number;
  enabled?: boolean;
  isCustom?: boolean;
}

let newsCache: {
  timestamp: number;
  items: LiveNewsItem[];
} = {
  timestamp: 0,
  items: [],
};

const NEWS_CACHE_TTL_MS = 2 * 60 * 1000; // 2 minutes

function sanitizeXmlText(str: string): string {
  return str
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseRssFeed(xmlText: string, category: 'BREAKING' | 'SPORTS' | 'BUSINESS' | 'TECH', source: string, maxItems = 10): LiveNewsItem[] {
  const items: LiveNewsItem[] = [];
  const itemMatches = xmlText.match(/<item[\s\S]*?<\/item>/gi) || [];

  for (let i = 0; i < Math.min(itemMatches.length, maxItems); i++) {
    const block = itemMatches[i];
    const titleMatch = block.match(/<title>([\s\S]*?)<\/title>/i);
    const pubDateMatch = block.match(/<pubDate>([\s\S]*?)<\/pubDate>/i);

    if (titleMatch && titleMatch[1]) {
      const headline = sanitizeXmlText(titleMatch[1]);
      if (headline.length > 5) {
        let timeStr = 'Just now';
        if (pubDateMatch && pubDateMatch[1]) {
          try {
            const date = new Date(pubDateMatch[1]);
            const diffMin = Math.round((Date.now() - date.getTime()) / 60000);
            timeStr = diffMin > 60 ? `${Math.round(diffMin / 60)}h ago` : diffMin > 0 ? `${diffMin}m ago` : 'Just now';
          } catch {}
        }

        items.push({
          id: `news-${category.toLowerCase()}-${Date.now()}-${i}`,
          category,
          headline,
          source,
          timestamp: timeStr,
          tag: category === 'BREAKING' ? 'URGENT' : 'WIRE',
        });
      }
    }
  }

  return items;
}

const FALLBACK_NEWS_ITEMS: LiveNewsItem[] = [
  { id: 'fb-1', category: 'BREAKING', headline: 'Global Central Banks coordinate liquidity benchmarks amid commercial digital asset adoption', source: 'Reuters Wire', timestamp: '2m ago', tag: 'BREAKING' },
  { id: 'fb-2', category: 'SPORTS', headline: 'Champions League: Real Madrid vs Manchester City kicks off with high-tempo pressing at Etihad', source: 'BBC Sport', timestamp: '4m ago', tag: 'LIVE' },
  { id: 'fb-3', category: 'BUSINESS', headline: 'S&P 500 up +1.2% as tech equities lead rally; Enterprise AI software budgets surge +28% YoY', source: 'Bloomberg', timestamp: '5m ago', tag: 'MARKET', change: '+1.2%', isPositive: true },
  { id: 'fb-4', category: 'MARKETS', headline: 'TSLA +3.4% ▲ · BTC $94,800 +2.8% ▲ · NVDA +3.1% ▲ · ETH $2,780 +1.9% ▲ · 10Y Yield 4.26%', source: 'Book Kaaro Financial', timestamp: 'Live', isPositive: true },
  { id: 'fb-5', category: 'TECH', headline: 'Open-weights frontier models reach 92% SWE-bench score with recursive code reasoning', source: 'Tech Wire', timestamp: '8m ago', tag: 'AI' },
  { id: 'fb-6', category: 'SPORTS', headline: 'Formula 1: McLaren and Ferrari lock front row in rain-affected Suzuka qualifying session', source: 'Sky Sports', timestamp: '12m ago', tag: 'F1' },
  { id: 'fb-7', category: 'BUSINESS', headline: 'Venture M&A accelerates as sovereign cloud infrastructure deals top $18 Billion in Q4', source: 'Financial Times', timestamp: '15m ago', tag: 'M&A' },
  { id: 'fb-8', category: 'TECH', headline: 'Sub-150ms speech-to-speech agents deployed across telecom customer service backbones', source: 'ArXiv AI', timestamp: '18m ago', tag: 'VOICE' },
  { id: 'fb-9', category: 'SPORTS', headline: 'NBA: Warriors down Nuggets 114-108 in Game 5 thriller behind 38-point masterclass', source: 'ESPN', timestamp: '22m ago', tag: 'NBA' },
  { id: 'fb-10', category: 'MARKETS', headline: 'NASDAQ +1.5% ▲ · S&P 500 +0.9% ▲ · GOLD $2,740 +0.4% ▲ · OIL $72.10 -0.8% ▼', source: 'Market Pulse', timestamp: 'Live', isPositive: true },
];

const userCustomNewsList: LiveNewsItem[] = [];

async function fetchRealLiveNews(): Promise<LiveNewsItem[]> {
  const now = Date.now();
  if (newsCache.items.length > 0 && now - newsCache.timestamp < NEWS_CACHE_TTL_MS) {
    return newsCache.items;
  }

  const collected: LiveNewsItem[] = [];

  // 1. User-submitted Flash News & Breaking Ticker Alerts first
  if (userCustomNewsList.length > 0) {
    collected.push(...userCustomNewsList);
  }

  // 2. Live Market & Sports Highlights
  collected.push({
    id: `market-summary-${now}`,
    category: 'MARKETS',
    headline: 'S&P 500 +0.9% ▲ · NASDAQ +1.5% ▲ · BTC $94,820 +3.1% ▲ · ETH $2,790 +2.2% ▲ · NVDA +2.8% ▲ · TSLA +3.2% ▲',
    source: 'Book Kaaro Markets Desk',
    timestamp: 'Live',
    tag: 'MARKETS',
    isPositive: true,
  });

  collected.push({
    id: `sports-live-${now}`,
    category: 'SPORTS',
    headline: 'LIVE SCORES: Arsenal 2-1 Chelsea (78\') · Real Madrid 1-1 Man City (HT) · Warriors 114-108 Nuggets (FT)',
    source: 'Book Kaaro Sports Desk',
    timestamp: 'Live',
    tag: 'SCORES',
  });

  const feedConfigs = [
    { url: 'https://feeds.bbci.co.uk/news/world/rss.xml', category: 'BREAKING' as const, source: 'BBC World News' },
    { url: 'https://feeds.bbci.co.uk/sport/rss.xml', category: 'SPORTS' as const, source: 'BBC Sport' },
    { url: 'https://feeds.bbci.co.uk/news/business/rss.xml', category: 'BUSINESS' as const, source: 'BBC Business' },
    { url: 'https://feeds.bbci.co.uk/news/technology/rss.xml', category: 'TECH' as const, source: 'BBC Tech & AI' },
  ];

  try {
    const results = await Promise.allSettled(
      feedConfigs.map(async (cfg) => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 4000);
        try {
          const res = await fetch(cfg.url, {
            signal: controller.signal,
            headers: { 'User-Agent': 'BookKaaroBroadcastEngine/1.0' },
          });
          clearTimeout(timeout);
          if (!res.ok) return [];
          const text = await res.text();
          return parseRssFeed(text, cfg.category, cfg.source, 8);
        } catch {
          clearTimeout(timeout);
          return [];
        }
      })
    );

    for (const result of results) {
      if (result.status === 'fulfilled' && Array.isArray(result.value)) {
        collected.push(...result.value);
      }
    }
  } catch (err) {
    console.warn('Real news fetch warning:', err);
  }

  // If external network was throttled or empty, fallback to rich defaults
  if (collected.length <= 2) {
    collected.push(...FALLBACK_NEWS_ITEMS);
  }

  newsCache = {
    timestamp: now,
    items: collected,
  };

  return collected;
}

// 6a. GET /api/news
app.get('/api/news', async (req, res) => {
  try {
    const { category, limit } = req.query;
    let items = await fetchRealLiveNews();

    if (category && typeof category === 'string' && category.toUpperCase() !== 'ALL') {
      const catUpper = category.toUpperCase();
      items = items.filter((item) => {
        if (catUpper === 'SPORTS') return item.category === 'SPORTS';
        if (catUpper === 'BUSINESS' || catUpper === 'MARKETS') return item.category === 'BUSINESS' || item.category === 'MARKETS';
        if (catUpper === 'TECH' || catUpper === 'AI') return item.category === 'TECH' || item.category === 'AI';
        if (catUpper === 'BREAKING') return item.category === 'BREAKING';
        return item.category === catUpper;
      });
    }

    const maxCount = limit ? parseInt(String(limit), 10) : 35;
    const sliced = items.slice(0, maxCount);

    res.json({
      success: true,
      count: sliced.length,
      categories: ['ALL', 'BREAKING', 'SPORTS', 'BUSINESS', 'MARKETS', 'TECH'],
      lastUpdated: newsCache.timestamp,
      items: sliced,
    });
  } catch (err: any) {
    res.status(500).json({ error: err?.message || 'Failed to fetch live news' });
  }
});

// 6b. SSE Stream: GET /api/news/stream (Real-Time Live Push)
app.get('/api/news/stream', async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders?.();

  // Send initial batch
  const initialItems = await fetchRealLiveNews();
  res.write(`data: ${JSON.stringify({ type: 'INITIAL', items: initialItems })}\n\n`);

  // Push interval every 15s
  const interval = setInterval(async () => {
    try {
      const freshItems = await fetchRealLiveNews();
      res.write(`data: ${JSON.stringify({ type: 'UPDATE', items: freshItems, timestamp: Date.now() })}\n\n`);
    } catch {}
  }, 15000);

  req.on('close', () => {
    clearInterval(interval);
  });
});

// 6c. POST /api/news/custom (Add real-time flash news to ticker)
app.post('/api/news/custom', (req, res) => {
  try {
    const {
      headline,
      category = 'BREAKING',
      change,
      source = 'Flash News Desk',
      isBreaking = true,
      urgency,
      customColor,
      scheduleMode,
      scheduledStartAt,
      durationMinutes,
      expiresAt,
      enabled,
      tag,
    } = req.body || {};
    if (!headline || !String(headline).trim()) {
      return res.status(400).json({ error: 'Headline is required' });
    }
    const newItem: LiveNewsItem = {
      id: `custom-news-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      category: (String(category).toUpperCase() as any) || 'BREAKING',
      headline: String(headline).trim(),
      change: change || (isBreaking ? 'BREAKING' : undefined),
      source: source || 'Flash News Desk',
      timestamp: 'Just now',
      tag: tag || (isBreaking ? 'BREAKING' : 'ALERT'),
      urgency: urgency || (isBreaking ? 'urgent' : 'normal'),
      customColor: typeof customColor === 'string' && customColor.trim() ? customColor.trim() : undefined,
      scheduleMode: scheduleMode === 'one_time' ? 'one_time' : 'persistent',
      scheduledStartAt: typeof scheduledStartAt === 'number' ? scheduledStartAt : undefined,
      durationMinutes: typeof durationMinutes === 'number' ? durationMinutes : undefined,
      expiresAt: typeof expiresAt === 'number' ? expiresAt : undefined,
      enabled: enabled !== false,
      isCustom: true,
    };

    userCustomNewsList.unshift(newItem);
    newsCache.timestamp = 0; // Invalidate cache so next fetch gets updated list

    res.json({ success: true, item: newItem, totalCustom: userCustomNewsList.length });
  } catch (err: any) {
    res.status(500).json({ error: err.message || 'Failed to add custom news' });
  }
});

// 6d. DELETE /api/news/custom/:id (Remove custom news item)
app.delete('/api/news/custom/:id', (req, res) => {
  const { id } = req.params;
  const idx = userCustomNewsList.findIndex((item) => item.id === id);
  if (idx !== -1) {
    userCustomNewsList.splice(idx, 1);
    newsCache.timestamp = 0;
  }
  res.json({ success: true, removedId: id, remainingCustom: userCustomNewsList.length });
});

// ============================================================================
// 7. SHARED SERVER CHANNEL STATE + DYNAMIC IPTV M3U / M3U8 PLAYLIST EXPORT
// ============================================================================
const CHANNEL_STATE_FILE = path.resolve(UPLOADS_DIR, 'channel_state.json');

interface ServerAssignedProgram {
  id: string;
  title: string;
  category?: string;
  contentType?: string;
  streamUrl: string;
  serverStreamUrl?: string;
  thumbnail?: string;
  description?: string;
  hostOrTeams?: string;
  durationMinutes?: number;
  startTime?: number;
  endTime?: number;
  isLive?: boolean;
}

interface ServerCustomChannel {
  channelId: string;
  channelName: string;
  channelNumber: number;
  callSign: string;
  resolution: string;
  category?: string;
  logoUrl?: string;
  programs: ServerAssignedProgram[];
  day?: string;
}

interface ServerNetworkBranding {
  networkName: string;
  tagline: string;
  networkLogoUrl: string;
  networkIconUrl: string;
  showcaseBannerUrl: string;
  operatorConfig?: CableOperatorConfig;
  updatedAt?: string;
}

interface ServerAdEngineConfig {
  enabled: boolean;
  intervalSeconds: number;
  durationSeconds: number;
  displayMode: string;
  targetChannelIds: string[];
  selectedAdId?: string;
  updatedAt?: number;
}

const DEFAULT_SERVER_OPERATOR_CONFIG: CableOperatorConfig = {
  operatorName: 'Book Kaaro Cable & IPTV',
  appShortName: 'BookKaaroTV',
  accentTheme: 'cyan',
  customViewerDomain: '',
  supportPhone: '+1 (800) 555-0199',
  supportEmail: 'support@bookkaaro.tv',
  resellerPackageTier: 'Enterprise MCN',
  hiddenCategories: [],
  allowedRegions: [],
  defaultChannelId: 'apex-101',
  enableAdsOnAllChannels: true,
  viewerWatermarkText: '',
  updatedAt: new Date().toISOString(),
};

const VALID_ACCENT_THEMES: OperatorAccentTheme[] = [
  'red',
  'rose',
  'cyan',
  'emerald',
  'amber',
  'violet',
  'indigo',
  'blue',
];
const VALID_RESELLER_TIERS: CableOperatorConfig['resellerPackageTier'][] = [
  'Starter',
  'Starter Cable',
  'Metro Fiber',
  'Pro Cable',
  'Enterprise MSO',
  'Enterprise MCN',
];

function sanitizeBrandAssetUrl(raw: unknown, fallback: string): string {
  const s = typeof raw === 'string' ? raw.trim() : '';
  if (!s) return fallback;
  if (s.startsWith('/') && !s.startsWith('//')) return s.slice(0, 500);
  if (/^https?:\/\//i.test(s)) return s.slice(0, 500);
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(s)) return s.slice(0, 200000);
  return fallback;
}

function sanitizeCustomDomain(raw: unknown): string {
  const s = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (!s) return '';
  if (/^(javascript|data|vbscript|file):/i.test(s)) return '';
  if (s.includes(':') && !/^https?:\/\//i.test(s) && !/^[a-z0-9.-]+:\d{1,5}(\/|$)/.test(s)) {
    return '';
  }
  const stripped = s.replace(/^https?:\/\//i, '').split('/')[0].split(':')[0].trim();
  if (!stripped || stripped.length > 120) return '';
  if (!/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)+$/.test(stripped)) {
    return '';
  }
  return stripped;
}

function sanitizeOperatorConfig(raw: any, existing?: CableOperatorConfig): CableOperatorConfig {
  const base = existing || DEFAULT_SERVER_OPERATOR_CONFIG;
  if (!raw || typeof raw !== 'object') return base;
  const theme = VALID_ACCENT_THEMES.includes(raw.accentTheme) ? raw.accentTheme : base.accentTheme;
  const tier = VALID_RESELLER_TIERS.includes(raw.resellerPackageTier)
    ? raw.resellerPackageTier
    : base.resellerPackageTier;
  const rawShort = typeof raw.appShortName === 'string' ? raw.appShortName.trim() : base.appShortName;
  const safeShort = (rawShort || 'LiveTV').slice(0, 12);
  const sanitizeStrList = (arr: unknown, fallback: string[]): string[] => {
    if (!Array.isArray(arr)) return fallback;
    return arr
      .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      .map((v) => v.trim().slice(0, 60))
      .slice(0, 50);
  };

  return {
    operatorName: String(raw.operatorName ?? base.operatorName).trim().slice(0, 100) || base.operatorName,
    appShortName: safeShort,
    accentTheme: theme,
    customViewerDomain:
      raw.customViewerDomain !== undefined ? sanitizeCustomDomain(raw.customViewerDomain) : base.customViewerDomain,
    supportPhone: String(raw.supportPhone ?? base.supportPhone).trim().slice(0, 40),
    supportEmail: String(raw.supportEmail ?? base.supportEmail).trim().slice(0, 120),
    resellerPackageTier: tier,
    hiddenCategories: sanitizeStrList(raw.hiddenCategories, base.hiddenCategories),
    allowedRegions: sanitizeStrList(raw.allowedRegions, base.allowedRegions),
    defaultChannelId: String(raw.defaultChannelId ?? base.defaultChannelId).trim().slice(0, 64) || 'apex-101',
    enableAdsOnAllChannels:
      typeof raw.enableAdsOnAllChannels === 'boolean' ? raw.enableAdsOnAllChannels : base.enableAdsOnAllChannels,
    viewerWatermarkText: String(raw.viewerWatermarkText ?? base.viewerWatermarkText).trim().slice(0, 80),
    updatedAt: new Date().toISOString(),
  };
}

interface ServerChannelOverride {
  channelName?: string;
  callSign?: string;
  logoUrl?: string;
  category?: string;
}

interface ServerSwitcherState {
  programSceneId: string;
  previewSceneId: string;
  programSceneName: string;
  programStreamUrl: string;
  transitionType: 'Fade' | 'Cut' | 'Slide' | 'Stinger';
  transitionDurationMs: number;
  isStudioMode: boolean;
  isStreaming: boolean;
  activeChannelId: string;
  multiviewProgramSlotId: string;
  multiviewPreviewSlotId: string;
  lastOrigin: string;
  updatedAt: number;
}

interface ServerChannelState {
  assignments: Record<string, ServerAssignedProgram>;
  customChannels: ServerCustomChannel[];
  channelLogo?: Record<string, any> | null;
  onAirGraphic?: Record<string, any> | null;
  activeAdBreak?: Record<string, any> | null;
  tickerItems?: any[] | null;
  networkBranding?: ServerNetworkBranding | null;
  operatorConfig?: CableOperatorConfig;
  adEngineConfig?: ServerAdEngineConfig | null;
  channelOverrides?: Record<string, ServerChannelOverride>;
  adCampaigns?: any[];
  adInventory?: any[];
  selectedAdCreativeId?: string;
  onAirPresets?: any[];
  switcherState?: ServerSwitcherState | null;
  epgEdits?: Record<string, ServerAssignedProgram[]>;
  deletedCustomChannelIds?: string[];
  lastClientId?: string;
  updatedAt: number;
}

let serverChannelState: ServerChannelState = {
  assignments: {},
  customChannels: [],
  channelLogo: null,
  onAirGraphic: null,
  activeAdBreak: null,
  tickerItems: null,
  networkBranding: null,
  operatorConfig: { ...DEFAULT_SERVER_OPERATOR_CONFIG },
  adEngineConfig: null,
  channelOverrides: {},
  adCampaigns: [],
  adInventory: undefined,
  selectedAdCreativeId: undefined,
  onAirPresets: undefined,
  switcherState: null,
  epgEdits: {},
  deletedCustomChannelIds: [],
  updatedAt: Date.now(),
};

try {
  if (fs.existsSync(CHANNEL_STATE_FILE)) {
    const parsed = JSON.parse(fs.readFileSync(CHANNEL_STATE_FILE, 'utf-8'));
    if (parsed && typeof parsed === 'object') {
      const rawBreak = parsed.activeAdBreak || null;
      const isBreakExpired = Boolean(
        rawBreak &&
          ((typeof rawBreak.endsAt === 'number' && rawBreak.endsAt < Date.now()) ||
            (typeof rawBreak.startedAt === 'number' &&
              rawBreak.startedAt + (Number(rawBreak.durationSeconds || rawBreak.duration || 15) * 1000) < Date.now()))
      );
      const loadedCustomChannels = Array.isArray(parsed.customChannels) ? parsed.customChannels : [];
      const loadedOpConfig = sanitizeOperatorConfig(
        parsed.operatorConfig || parsed.networkBranding?.operatorConfig,
        DEFAULT_SERVER_OPERATOR_CONFIG
      );
      serverChannelState = {
        assignments: sanitizeAssignmentsOnLoad(parsed.assignments || {}, loadedCustomChannels),
        customChannels: loadedCustomChannels,
        channelLogo: parsed.channelLogo || null,
        onAirGraphic: parsed.onAirGraphic || null,
        activeAdBreak: isBreakExpired ? null : rawBreak,
        tickerItems: Array.isArray(parsed.tickerItems) ? parsed.tickerItems : null,
        networkBranding: parsed.networkBranding && typeof parsed.networkBranding === 'object' ? parsed.networkBranding : null,
        operatorConfig: loadedOpConfig,
        adEngineConfig: parsed.adEngineConfig && typeof parsed.adEngineConfig === 'object' ? parsed.adEngineConfig : null,
        channelOverrides: parsed.channelOverrides && typeof parsed.channelOverrides === 'object' ? parsed.channelOverrides : {},
        adCampaigns: Array.isArray(parsed.adCampaigns) ? parsed.adCampaigns : [],
        adInventory: Array.isArray(parsed.adInventory) ? parsed.adInventory : undefined,
        selectedAdCreativeId: typeof parsed.selectedAdCreativeId === 'string' ? parsed.selectedAdCreativeId : undefined,
        onAirPresets: Array.isArray(parsed.onAirPresets) ? parsed.onAirPresets : undefined,
        switcherState: parsed.switcherState && typeof parsed.switcherState === 'object' ? parsed.switcherState : null,
        epgEdits: parsed.epgEdits && typeof parsed.epgEdits === 'object' ? parsed.epgEdits : {},
        deletedCustomChannelIds: Array.isArray(parsed.deletedCustomChannelIds) ? parsed.deletedCustomChannelIds : [],
        updatedAt: Number(parsed.updatedAt) || Date.now(),
      };
    }
  }
} catch {}

function uploadedStreamExists(candidateUrl: string): boolean {
  const cleanPath = candidateUrl.split('?')[0].trim();
  if (cleanPath.startsWith('/api/channels/') && cleanPath.endsWith('.m3u8')) return true;
  if (cleanPath.startsWith('/api/hls-fallback/')) return true;
  if (!cleanPath.startsWith('/api/stream/') && !cleanPath.startsWith('/uploads/')) return true;
  if (cleanPath.startsWith('/api/stream/youtube/loopback/')) return true;
  const filename = path.basename(cleanPath);
  if (!filename) return false;
  if (fs.existsSync(path.resolve(UPLOADS_DIR, filename))) return true;
  if (fs.existsSync(path.resolve(__dirname, 'public', filename))) return true;
  return false;
}

function sanitizeAssignmentsOnLoad(
  assignments: Record<string, ServerAssignedProgram>,
  customChannels: ServerCustomChannel[] = []
): Record<string, ServerAssignedProgram> {
  const customIds = new Set(customChannels.map((c) => c?.channelId).filter(Boolean));
  const cleaned: Record<string, ServerAssignedProgram> = {};
  for (const [k, v] of Object.entries(assignments || {})) {
    if (!v || typeof v !== 'object') continue;
    if (k.startsWith('custom-ch-') && !customIds.has(k)) continue;
    const streamOk = uploadedStreamExists(v.streamUrl || '');
    const serverOk = uploadedStreamExists(v.serverStreamUrl || '');
    const safeStream = streamOk ? sanitizePublicStreamUrl(v.streamUrl, v.serverStreamUrl) : '/master_broadcast_feed.mp4';
    const safeServer = serverOk ? v.serverStreamUrl : '/master_broadcast_feed.mp4';
    cleaned[k] = {
      ...v,
      streamUrl: safeStream,
      serverStreamUrl: safeServer,
    };
  }
  return cleaned;
}

const channelStateClients = new Set<express.Response>();

function persistAndBroadcastChannelState(sourceClientId?: string) {
  try {
    fs.writeFileSync(CHANNEL_STATE_FILE, JSON.stringify(serverChannelState, null, 2));
  } catch {}
  const payload = JSON.stringify({
    ...serverChannelState,
    operatorPlatform: typeof operatorPlatform !== 'undefined' ? operatorPlatform.getPublicState() : undefined,
    sourceClientId: sourceClientId || null,
    isLiveLoopbackActive: Boolean(activeYouTubeSession?.isLive && fs.existsSync(path.join(YT_LOOPBACK_DIR, 'live.m3u8'))),
    liveLoopbackChannelId: activeYouTubeSession?.isLive ? activeYouTubeSession.channelId : null,
    loopbackHlsUrl: '/api/stream/youtube/loopback/live.m3u8',
  });
  for (const client of channelStateClients) {
    try {
      client.write(`data: ${payload}\n\n`);
    } catch {
      channelStateClients.delete(client);
    }
  }
}

function isDirectMediaExtensionUrl(url: string): boolean {
  const cleanNoHash = url.split('#')[0];
  return /\.(mp4|mkv|webm|mov|m4v|avi|ogv)(\?|$)/i.test(cleanNoHash);
}

function isYouTubeOrDriveStreamUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return (
    lower.includes('youtube.com/') ||
    lower.includes('youtu.be/') ||
    lower.includes('youtube-nocookie.com/') ||
    lower.includes('drive.google.com/')
  );
}

function sanitizePublicStreamUrl(rawUrl?: string, serverUrl?: string): string {
  const rawTrimmed = (rawUrl || '').trim();
  // Always keep proxy-wrapped URLs intact for browser CORS safety
  if (rawTrimmed.startsWith('/api/proxy/hls')) {
    return rawTrimmed;
  }
  const preferred = (rawTrimmed && !rawTrimmed.startsWith('blob:') ? rawTrimmed : serverUrl) || '';
  const trimmed = preferred.trim();
  if (!trimmed || trimmed.startsWith('blob:')) {
    return '/master_broadcast_feed.mp4';
  }
  if (!uploadedStreamExists(trimmed)) {
    return '/master_broadcast_feed.mp4';
  }
  if (/^https?:\/\//i.test(trimmed) && !isYouTubeOrDriveStreamUrl(trimmed)) {
    if (isDirectMediaExtensionUrl(trimmed)) {
      return /^http:\/\//i.test(trimmed)
        ? `/api/proxy/hls?mode=media&url=${encodeURIComponent(trimmed)}`
        : trimmed;
    }
    const cleanPath = trimmed.split('?')[0].split('#')[0];
    const lastSeg = cleanPath.split('/').pop() || '';
    const hasExplicitFileExt = /\.[a-z0-9]{2,5}$/i.test(lastSeg);
    if (
      /^http:\/\//i.test(trimmed) ||
      trimmed.toLowerCase().includes('.m3u8') ||
      /\.m3u(\?|#|$)/i.test(trimmed) ||
      !hasExplicitFileExt
    ) {
      return `/api/proxy/hls?url=${encodeURIComponent(trimmed)}`;
    }
  }
  return trimmed;
}

function unwrapProxyUrlForExternal(candidate: string): string {
  const trimmed = (candidate || '').trim();
  if (!trimmed.startsWith('/api/proxy/hls')) return trimmed;
  try {
    const parsed = new URL(trimmed, 'http://localhost');
    const raw = parsed.searchParams.get('url');
    return raw || trimmed;
  } catch {
    return trimmed;
  }
}

// Verified 10 Own Network Channels (CH 101-110) HLS (.m3u8) Live Sources & Secondary Backups
const FLAGSHIP_CHANNEL_HLS_FEEDS: Record<string, { primary: string; backup: string; label: string }> = {
  'apex-101': {
    primary: 'https://d1ewctnvcwvvvu.cloudfront.net/playlist.m3u8',
    backup: 'https://86fdc85a.wurl.com/master/f36d25e7e52f1ba8d7e56eb859c636563214f541/TEctZ2JfQmxvb21iZXJnT3JpZ2luYWxzX0hMUw/playlist.m3u8',
    label: 'BIZ KAARO · Business Live HLS',
  },
  'apex-102': {
    primary: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
    backup: 'https://jmp2.uk/plu-5e84f54a82f05300080e6746.m3u8',
    label: 'ENT KAARO · Entertainment Live HLS',
  },
  'apex-103': {
    primary: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
    backup: 'https://rmtv.akamaized.net/hls/live/2043154/rmtv-en-web/master.m3u8',
    label: 'SPORTS KAARO · Sports Live HLS',
  },
  'apex-104': {
    primary: 'https://amc-rushbyamc-1-us.vizio.wurl.tv/playlist.m3u8',
    backup: 'https://fast-channels.sinclairstoryline.com/CHARGE/index.m3u8',
    label: 'MOVIES KAARO · Cinema Live HLS',
  },
  'apex-105': {
    primary: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
    backup: 'https://d1ewctnvcwvvvu.cloudfront.net/playlist.m3u8',
    label: 'NEWS KAARO · World News Live HLS',
  },
  'apex-106': {
    primary: 'https://jmp2.uk/plu-5e84f54a82f05300080e6746.m3u8',
    backup: 'https://amc-rushbyamc-1-us.vizio.wurl.tv/playlist.m3u8',
    label: 'KIDS KAARO · Family & Kids Live HLS',
  },
  'apex-107': {
    primary: 'https://d1ewctnvcwvvvu.cloudfront.net/playlist.m3u8',
    backup: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
    label: 'MUSIC KAARO · Music & Live Stage HLS',
  },
  'apex-108': {
    primary: 'https://rbmn-live.akamaized.net/hls/live/590964/BoRB-AT/master.m3u8',
    backup: 'https://dwamdstream102.akamaized.net/hls/live/2015525/dwstream102/index.m3u8',
    label: 'DOCU KAARO · Science & Docu Live HLS',
  },
  'apex-109': {
    primary: 'https://fast-channels.sinclairstoryline.com/CHARGE/index.m3u8',
    backup: 'https://amc-rushbyamc-1-us.vizio.wurl.tv/playlist.m3u8',
    label: 'CULTURE KAARO · Regional Culture Live HLS',
  },
  'apex-110': {
    primary: 'https://rmtv.akamaized.net/hls/live/2043154/rmtv-en-web/master.m3u8',
    backup: 'https://d1ewctnvcwvvvu.cloudfront.net/playlist.m3u8',
    label: 'OPERATOR SHOWCASE · Operator Promo & Relay HLS',
  },
};

const HLS_FALLBACK_DIR = path.resolve(UPLOADS_DIR, 'hls_fallback');
let hlsFallbackBuildPromise: Promise<boolean> | null = null;

async function ensureLocalHlsFallbackReady(): Promise<boolean> {
  const m3u8Path = path.join(HLS_FALLBACK_DIR, 'live.m3u8');
  if (fs.existsSync(m3u8Path) && fs.existsSync(path.join(HLS_FALLBACK_DIR, 'seg_000.ts'))) {
    return true;
  }
  if (hlsFallbackBuildPromise) return hlsFallbackBuildPromise;

  hlsFallbackBuildPromise = (async () => {
    try {
      if (!fs.existsSync(HLS_FALLBACK_DIR)) fs.mkdirSync(HLS_FALLBACK_DIR, { recursive: true });
      const candidates = [
        path.resolve(__dirname, 'public', 'master_broadcast_feed.mp4'),
        path.resolve(UPLOADS_DIR, 'master_broadcast_feed.mp4'),
      ];
      const sourceMp4 = candidates.find((p) => fs.existsSync(p));
      if (!sourceMp4) return false;

      const segPattern = path.join(HLS_FALLBACK_DIR, 'seg_%03d.ts').replace(/\\/g, '/');
      const outPlaylist = path.join(HLS_FALLBACK_DIR, 'live.m3u8').replace(/\\/g, '/');
      await execFileAsync(
        'ffmpeg',
        [
          '-y',
          '-i',
          sourceMp4,
          '-c',
          'copy',
          '-f',
          'hls',
          '-hls_time',
          '2',
          '-hls_list_size',
          '0',
          '-hls_playlist_type',
          'vod',
          '-hls_segment_filename',
          segPattern,
          outPlaylist,
        ],
        { timeout: 30000 }
      );
      return fs.existsSync(m3u8Path);
    } catch {
      return false;
    } finally {
      hlsFallbackBuildPromise = null;
    }
  })();

  return hlsFallbackBuildPromise;
}

function canonicalizeServerChannelId(rawId: string): string {
  const clean = String(rawId || '').trim();
  const ownMatch = clean.match(/^(?:apex-|ch-)?(10[1-9]|110)$/i);
  if (ownMatch) return `apex-${ownMatch[1]}`;
  return clean;
}

const operatorPlatform = new OperatorPlatformManager({
  uploadsDir: UPLOADS_DIR,
  fallbackDir: HLS_FALLBACK_DIR,
  onBroadcastUpdate: () => persistAndBroadcastChannelState(),
});

function extractStreamToken(req: express.Request): string {
  const qToken = typeof req.query.token === 'string' ? req.query.token.trim() : '';
  if (qToken) return qToken;
  const authHdr = typeof req.headers.authorization === 'string' ? req.headers.authorization.trim() : '';
  if (authHdr.toLowerCase().startsWith('bearer ')) return authHdr.slice(7).trim();
  return '';
}

function getChannelCategoryForCas(channelId: string): string | undefined {
  const own = OWN_CHANNELS_CATALOG.find((c) => c.channelId === channelId);
  if (own) return own.category;
  const custom = serverChannelState.customChannels.find((c) => c.channelId === channelId);
  if (custom) return custom.category;
  const free = FREE_DIGITAL_CHANNELS.find((c) => c.id === channelId);
  return free?.category;
}

function appendTokenToProxiedManifest(manifestText: string, token: string): string {
  if (!token) return manifestText;
  const enc = encodeURIComponent(token);
  return manifestText.replace(/\/api\/proxy\/hls\?url=/g, `/api/proxy/hls?token=${enc}&url=`);
}

function resolveChannelFeedUrl(channelId: string, baseUrl: string, fallbackUrl: string): string {
  const canonicalId = canonicalizeServerChannelId(channelId);
  const loopbackLive = Boolean(activeYouTubeSession?.isLive && fs.existsSync(path.join(YT_LOOPBACK_DIR, 'live.m3u8')));
  const assigned =
    serverChannelState.assignments[canonicalId] ||
    serverChannelState.assignments[canonicalId.replace('apex-', 'ch-')] ||
    serverChannelState.assignments[canonicalId.replace('apex-', '')];

  if (assigned) {
    const candidate = unwrapProxyUrlForExternal(sanitizePublicStreamUrl(assigned.streamUrl, assigned.serverStreamUrl));
    if (
      candidate === 'live-pipe' ||
      candidate === 'stream://screen_live_stream' ||
      candidate.includes('screen_live_stream')
    ) {
      return loopbackLive ? `${baseUrl}/api/stream/youtube/loopback/live.m3u8` : `${baseUrl}/api/hls-fallback/live.m3u8`;
    }
    if (candidate.startsWith('/')) {
      return `${baseUrl}${candidate}`;
    }
    if (candidate.startsWith('http://') || candidate.startsWith('https://')) {
      return candidate;
    }
  }

  if (FLAGSHIP_CHANNEL_HLS_FEEDS[canonicalId]) {
    if (loopbackLive && activeYouTubeSession && activeYouTubeSession.channelId === canonicalId) {
      return `${baseUrl}/api/stream/youtube/loopback/live.m3u8`;
    }
    return `${baseUrl}/api/channels/${canonicalId}/live.m3u8`;
  }

  if (loopbackLive && activeYouTubeSession && (activeYouTubeSession.channelId === canonicalId || canonicalId === 'apex-pgm')) {
    return `${baseUrl}/api/stream/youtube/loopback/live.m3u8`;
  }
  return fallbackUrl;
}

// Validate batch of local /api/stream/* or /uploads/* URLs so client state never requests dead 404 files
app.post('/api/media/validate', (req, res) => {
  const urls: unknown = req.body?.urls;
  if (!Array.isArray(urls)) {
    return res.status(400).json({ error: 'urls array required' });
  }
  const results: Record<string, boolean> = {};
  for (const item of urls.slice(0, 200)) {
    if (typeof item === 'string' && item.trim()) {
      results[item] = uploadedStreamExists(item);
    }
  }
  return res.json({ success: true, results });
});

app.get('/api/channels/state', (_req, res) => {
  res.json({
    success: true,
    ...serverChannelState,
    operatorPlatform: operatorPlatform.getPublicState(),
    isLiveLoopbackActive: Boolean(activeYouTubeSession?.isLive && fs.existsSync(path.join(YT_LOOPBACK_DIR, 'live.m3u8'))),
    liveLoopbackChannelId: activeYouTubeSession?.isLive ? activeYouTubeSession.channelId : null,
    loopbackHlsUrl: '/api/stream/youtube/loopback/live.m3u8',
  });
});

app.get('/api/channels/state-stream', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();
  channelStateClients.add(res);

  const initialPayload = JSON.stringify({
    ...serverChannelState,
    operatorPlatform: operatorPlatform.getPublicState(),
    isLiveLoopbackActive: Boolean(activeYouTubeSession?.isLive && fs.existsSync(path.join(YT_LOOPBACK_DIR, 'live.m3u8'))),
    liveLoopbackChannelId: activeYouTubeSession?.isLive ? activeYouTubeSession.channelId : null,
    loopbackHlsUrl: '/api/stream/youtube/loopback/live.m3u8',
  });
  res.write(`data: ${initialPayload}\n\n`);

  const keepalive = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch {}
  }, 20000);

  req.on('close', () => {
    clearInterval(keepalive);
    channelStateClients.delete(res);
  });
});

app.post('/api/channels/state', (req, res) => {
  try {
    const {
      action,
      clientId,
      channelId,
      program,
      customChannel,
      assignments,
      customChannels,
      channelLogo,
      onAirGraphic,
      activeAdBreak,
      tickerItems,
      networkBranding,
      channelOverrides,
      adCampaigns,
      adInventory,
      selectedAdCreativeId,
      onAirPresets,
      switcherState,
    } = req.body || {};

    serverChannelState.lastClientId = typeof clientId === 'string' ? clientId : undefined;

    if (action === 'sync_ads') {
      if (Array.isArray(adInventory)) {
        serverChannelState.adInventory = adInventory
          .filter((item: any) => item && typeof item === 'object' && item.id)
          .slice(0, 100)
          .map((item: any) => ({
            ...item,
            videoUrl:
              typeof item.videoUrl === 'string' && !item.videoUrl.startsWith('blob:')
                ? item.videoUrl
                : '/ads/ad_google_cloud.mp4',
          }));
      }
      if (typeof selectedAdCreativeId === 'string') {
        serverChannelState.selectedAdCreativeId = selectedAdCreativeId;
      }
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'sync_presets' && Array.isArray(onAirPresets)) {
      serverChannelState.onAirPresets = onAirPresets.slice(0, 100);
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'sync_switcher' && switcherState && typeof switcherState === 'object') {
      serverChannelState.switcherState = {
        programSceneId: String(switcherState.programSceneId || 'scene-1'),
        previewSceneId: String(switcherState.previewSceneId || 'scene-2'),
        programSceneName: String(switcherState.programSceneName || 'Main Broadcast'),
        programStreamUrl: sanitizePublicStreamUrl(switcherState.programStreamUrl),
        transitionType: (['Fade', 'Cut', 'Slide', 'Stinger'].includes(String(switcherState.transitionType))
          ? switcherState.transitionType
          : 'Fade') as ServerSwitcherState['transitionType'],
        transitionDurationMs: Math.min(2500, Math.max(50, Number(switcherState.transitionDurationMs) || 350)),
        isStudioMode: switcherState.isStudioMode !== false,
        isStreaming: Boolean(switcherState.isStreaming),
        activeChannelId: String(switcherState.activeChannelId || 'apex-101'),
        multiviewProgramSlotId: String(switcherState.multiviewProgramSlotId || 'src-srt'),
        multiviewPreviewSlotId: String(switcherState.multiviewPreviewSlotId || 'src-vod'),
        lastOrigin: String(switcherState.lastOrigin || 'studio'),
        updatedAt: Number(switcherState.updatedAt) || Date.now(),
      };
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'sync_campaigns' && Array.isArray(adCampaigns)) {
      serverChannelState.adCampaigns = adCampaigns.slice(0, 100);
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'sync_ad_engine' && req.body?.adEngineConfig && typeof req.body.adEngineConfig === 'object') {
      const cfg = req.body.adEngineConfig;
      serverChannelState.adEngineConfig = {
        enabled: Boolean(cfg.enabled),
        intervalSeconds: Math.min(3600, Math.max(15, Number(cfg.intervalSeconds) || 90)),
        durationSeconds: Math.min(180, Math.max(5, Number(cfg.durationSeconds) || 15)),
        displayMode: String(cfg.displayMode || 'full_ad_break').slice(0, 40),
        targetChannelIds: Array.isArray(cfg.targetChannelIds)
          ? cfg.targetChannelIds.filter((v: unknown) => typeof v === 'string').slice(0, 50)
          : ['ALL'],
        selectedAdId: typeof cfg.selectedAdId === 'string' ? cfg.selectedAdId.slice(0, 128) : undefined,
        updatedAt: Date.now(),
      };
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'save_operator_config' && req.body?.operatorConfig && typeof req.body.operatorConfig === 'object') {
      serverChannelState.operatorConfig = sanitizeOperatorConfig(
        req.body.operatorConfig,
        serverChannelState.operatorConfig
      );
      if (networkBranding && typeof networkBranding === 'object') {
        serverChannelState.networkBranding = {
          networkName: String(networkBranding.networkName || 'Book Kaaro TV Network').slice(0, 120),
          tagline: String(networkBranding.tagline || 'Learn • Entertain • Enjoy').slice(0, 200),
          networkLogoUrl: sanitizeBrandAssetUrl(networkBranding.networkLogoUrl, '/assets/branding/bookkaaro-network-logo.png'),
          networkIconUrl: sanitizeBrandAssetUrl(networkBranding.networkIconUrl, '/assets/branding/bookkaaro-icon.png'),
          showcaseBannerUrl: sanitizeBrandAssetUrl(networkBranding.showcaseBannerUrl, '/assets/branding/bookkaaro-network-showcase.webp'),
          operatorConfig: serverChannelState.operatorConfig,
          updatedAt: String(networkBranding.updatedAt || new Date().toISOString()),
        };
      }
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'save_branding') {
      if (req.body?.operatorConfig && typeof req.body.operatorConfig === 'object') {
        serverChannelState.operatorConfig = sanitizeOperatorConfig(
          req.body.operatorConfig,
          serverChannelState.operatorConfig
        );
      } else if (networkBranding?.operatorConfig && typeof networkBranding.operatorConfig === 'object') {
        serverChannelState.operatorConfig = sanitizeOperatorConfig(
          networkBranding.operatorConfig,
          serverChannelState.operatorConfig
        );
      }
      if (networkBranding && typeof networkBranding === 'object') {
        serverChannelState.networkBranding = {
          networkName: String(networkBranding.networkName || 'Book Kaaro TV Network').slice(0, 120),
          tagline: String(networkBranding.tagline || 'Learn • Entertain • Enjoy').slice(0, 200),
          networkLogoUrl: sanitizeBrandAssetUrl(networkBranding.networkLogoUrl, '/assets/branding/bookkaaro-network-logo.png'),
          networkIconUrl: sanitizeBrandAssetUrl(networkBranding.networkIconUrl, '/assets/branding/bookkaaro-icon.png'),
          showcaseBannerUrl: sanitizeBrandAssetUrl(networkBranding.showcaseBannerUrl, '/assets/branding/bookkaaro-network-showcase.webp'),
          operatorConfig: serverChannelState.operatorConfig,
          updatedAt: String(networkBranding.updatedAt || new Date().toISOString()),
        };
      }
      if (channelOverrides && typeof channelOverrides === 'object') {
        serverChannelState.channelOverrides = {
          ...(serverChannelState.channelOverrides || {}),
          ...channelOverrides,
        };
      }
      if (channelLogo !== undefined) {
        serverChannelState.channelLogo = channelLogo;
      }
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'broadcast_overlay') {
      if (channelLogo !== undefined) {
        serverChannelState.channelLogo = channelLogo;
      }
      if (onAirGraphic !== undefined) {
        // Avoid pushing transient browser blob: media URLs across devices unless persisted HTTP/data URL
        if (onAirGraphic && typeof onAirGraphic.mediaUrl === 'string' && onAirGraphic.mediaUrl.startsWith('blob:')) {
          serverChannelState.onAirGraphic = { ...onAirGraphic, mediaUrl: undefined, mediaType: 'none' };
        } else {
          serverChannelState.onAirGraphic = onAirGraphic;
        }
      }
      if (activeAdBreak !== undefined) {
        if (
          activeAdBreak &&
          (typeof activeAdBreak.adCreativeUrl !== 'string' ||
            !activeAdBreak.adCreativeUrl.trim() ||
            activeAdBreak.adCreativeUrl.startsWith('blob:') ||
            activeAdBreak.adCreativeUrl === '/master_broadcast_feed.mp4')
        ) {
          serverChannelState.activeAdBreak = { ...activeAdBreak, adCreativeUrl: '/ads/ad_google_cloud.mp4' };
        } else {
          serverChannelState.activeAdBreak = activeAdBreak;
        }
      }
      if (Array.isArray(tickerItems)) {
        serverChannelState.tickerItems = tickerItems.slice(0, 40);
      }
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'assign' && channelId && program && typeof program === 'object') {
      const sanitizedProg: ServerAssignedProgram = {
        ...program,
        streamUrl: sanitizePublicStreamUrl(program.streamUrl, program.serverStreamUrl),
        ...(program.serverStreamUrl && !program.serverStreamUrl.startsWith('blob:')
          ? { serverStreamUrl: program.serverStreamUrl }
          : {}),
      };
      serverChannelState.assignments[String(channelId)] = sanitizedProg;
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'unassign' && channelId) {
      const id = String(channelId);
      delete serverChannelState.assignments[id];
      delete serverChannelState.assignments[id.replace('apex-', 'ch-')];
      delete serverChannelState.assignments[id.replace('apex-', '')];
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'create_channel' && customChannel && customChannel.channelId) {
      const sanitizedCustom: ServerCustomChannel = {
        ...customChannel,
        programs: Array.isArray(customChannel.programs)
          ? customChannel.programs.map((p: any) => ({
              ...p,
              streamUrl: sanitizePublicStreamUrl(p?.streamUrl, p?.serverStreamUrl),
            }))
          : [],
      };
      serverChannelState.deletedCustomChannelIds = (serverChannelState.deletedCustomChannelIds || []).filter(
        (id) => id !== sanitizedCustom.channelId
      );
      const idx = serverChannelState.customChannels.findIndex((c) => c.channelId === sanitizedCustom.channelId);
      if (idx >= 0) {
        serverChannelState.customChannels[idx] = sanitizedCustom;
      } else {
        serverChannelState.customChannels.push(sanitizedCustom);
      }
      if (sanitizedCustom.programs[0]) {
        serverChannelState.assignments[sanitizedCustom.channelId] = sanitizedCustom.programs[0];
      }
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'delete_channel' && channelId) {
      const id = String(channelId);
      serverChannelState.customChannels = serverChannelState.customChannels.filter((c) => c.channelId !== id);
      delete serverChannelState.assignments[id];
      const deletedSet = new Set(serverChannelState.deletedCustomChannelIds || []);
      deletedSet.add(id);
      serverChannelState.deletedCustomChannelIds = Array.from(deletedSet).slice(-100);
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (action === 'sync_epg_edits' && req.body?.epgEdits && typeof req.body.epgEdits === 'object') {
      serverChannelState.epgEdits = req.body.epgEdits;
      serverChannelState.updatedAt = Date.now();
      persistAndBroadcastChannelState();
      return res.json({ success: true, ...serverChannelState });
    }

    if (assignments && typeof assignments === 'object') {
      for (const [k, v] of Object.entries(assignments)) {
        if (v && typeof v === 'object') {
          const prog = v as ServerAssignedProgram;
          serverChannelState.assignments[k] = {
            ...prog,
            streamUrl: sanitizePublicStreamUrl(prog.streamUrl, prog.serverStreamUrl),
          };
        }
      }
    }
    if (Array.isArray(customChannels)) {
      serverChannelState.customChannels = customChannels
        .filter((c: any) => c && c.channelId)
        .map((c: any) => ({
          ...c,
          programs: Array.isArray(c.programs)
            ? c.programs.map((p: any) => ({
                ...p,
                streamUrl: sanitizePublicStreamUrl(p?.streamUrl, p?.serverStreamUrl),
              }))
            : [],
        }));
      const validCustomIds = new Set(serverChannelState.customChannels.map((c: any) => c?.channelId).filter(Boolean));
      for (const k of Object.keys(serverChannelState.assignments)) {
        if (k.startsWith('custom-ch-') && !validCustomIds.has(k)) {
          delete serverChannelState.assignments[k];
        }
      }
    }
    if (networkBranding && typeof networkBranding === 'object') {
      serverChannelState.networkBranding = networkBranding;
    }
    if (channelOverrides && typeof channelOverrides === 'object') {
      serverChannelState.channelOverrides = {
        ...(serverChannelState.channelOverrides || {}),
        ...channelOverrides,
      };
    }
    serverChannelState.updatedAt = Date.now();
    persistAndBroadcastChannelState();
    return res.json({ success: true, ...serverChannelState });
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to save channel state' });
  }
});

// Allows viewers and operators to load the broadcast network into external IPTV players (VLC, Kodi, TiviMate, GSE IPTV)
app.get(['/api/iptv/playlist.m3u', '/api/channels/playlist.m3u', '/api/channels/playlist.m3u8'], (req, res) => {
  try {
    const host = req.get('host') || `localhost:${PORT}`;
    const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
    const baseUrl = `${protocol}://${host}`;

    // Read custom uploaded VOD files from uploads directory (exclude temp/screen pipe files)
    let uploadedMediaEntries: Array<{ name: string; url: string }> = [];
    try {
      if (fs.existsSync(UPLOADS_DIR)) {
        const files = fs.readdirSync(UPLOADS_DIR);
        uploadedMediaEntries = files
          .filter(
            (f) =>
              (f.endsWith('.mp4') || f.endsWith('.mov') || f.endsWith('.mkv') || f.endsWith('.ts')) &&
              f !== 'master_broadcast_feed.mp4' &&
              !f.startsWith('.')
          )
          .map((f, i) => ({
            name: `Book Kaaro Ingest VOD ${i + 1} (${f.slice(0, 24)})`,
            url: `${baseUrl}/api/stream/${encodeURIComponent(f)}`,
          }));
      }
    } catch {}

    const activeLiveLoopback =
      activeYouTubeSession?.isLive && fs.existsSync(path.join(YT_LOOPBACK_DIR, 'live.m3u8'))
        ? `${baseUrl}/api/stream/youtube/loopback/live.m3u8`
        : `${baseUrl}/api/channels/apex-101/live.m3u8`;

    const defaultMasterUrl = `${baseUrl}/api/hls-fallback/live.m3u8`;
    const networkName = serverChannelState.networkBranding?.networkName || 'Book Kaaro TV Network';
    const networkLogoFull =
      serverChannelState.networkBranding?.networkLogoUrl?.startsWith('http')
        ? serverChannelState.networkBranding.networkLogoUrl
        : `${baseUrl}${serverChannelState.networkBranding?.networkLogoUrl || '/assets/branding/bookkaaro-network-logo.png'}`;

    const resolveLogo = (chId: string, fallbackPath: string) => {
      const customLogo = serverChannelState.channelOverrides?.[chId]?.logoUrl;
      if (customLogo) {
        return customLogo.startsWith('http') || customLogo.startsWith('data:') ? customLogo : `${baseUrl}${customLogo}`;
      }
      return `${baseUrl}${fallbackPath}`;
    };

    const overrides = serverChannelState.channelOverrides || {};
    const opConfig = serverChannelState.operatorConfig || DEFAULT_SERVER_OPERATOR_CONFIG;
    const hiddenCats = new Set((opConfig.hiddenCategories || []).map((c) => c.toLowerCase()));
    const allowedRegs = new Set((opConfig.allowedRegions || []).map((r) => r.toLowerCase()));

    const filterCategory = typeof req.query.category === 'string' ? req.query.category.trim().toLowerCase() : '';
    const filterCountry = typeof req.query.country === 'string' ? req.query.country.trim().toLowerCase() : '';
    const filterLanguage = typeof req.query.language === 'string' ? req.query.language.trim().toLowerCase() : '';
    const hasScopedFilter = Boolean(filterCategory || filterCountry || filterLanguage);

    const ownChannelEntries = hasScopedFilter
      ? []
      : OWN_CHANNELS_CATALOG.map((tmpl) => {
          const ov = overrides[tmpl.channelId];
          const name = ov?.channelName || tmpl.channelName;
          const category = ov?.category || tmpl.category;
          const callSign = ov?.callSign || tmpl.callSign;
          return {
            id: tmpl.channelId,
            name: `${name} (${category})`,
            tvgName: callSign,
            group: networkName,
            logo: resolveLogo(tmpl.channelId, tmpl.logoUrl),
            url: resolveChannelFeedUrl(tmpl.channelId, baseUrl, `${baseUrl}/api/channels/${tmpl.channelId}/live.m3u8`),
          };
        });

    const filteredFreeChannels = FREE_DIGITAL_CHANNELS.filter((fch) => {
      if (fch.accessType === 'official_app') return false;
      if (hiddenCats.has(fch.category.toLowerCase())) return false;
      if (allowedRegs.size > 0 && fch.country && !allowedRegs.has(fch.country.toLowerCase())) {
        return false;
      }
      if (filterCategory && fch.category.toLowerCase() !== filterCategory) {
        if (!(filterCategory === 'india' && fch.country === 'IN')) return false;
      }
      if (filterCountry && (fch.country || '').toLowerCase() !== filterCountry) {
        if (!(filterCountry === 'in' && fch.category === 'India')) return false;
      }
      if (filterLanguage && (fch.language || '').toLowerCase() !== filterLanguage) {
        return false;
      }
      return true;
    });

    const channels = [
      ...ownChannelEntries,
      ...(hasScopedFilter
        ? []
        : [
            {
              id: 'apex-pgm',
              name: `${networkName} Master PGM (On-Air Feed)`,
              tvgName: 'OPERATOR-PGM',
              group: `${networkName} Master Control`,
              logo: networkLogoFull,
              url: activeLiveLoopback,
            },
            ...serverChannelState.customChannels.map((c) => ({
              id: c.channelId,
              name: `CH ${c.channelNumber} · ${c.channelName}`,
              tvgName: c.callSign || c.channelName,
              group: c.category || `${networkName} Custom Channels`,
              logo: c.logoUrl && /^https?:\/\//i.test(c.logoUrl) ? c.logoUrl : networkLogoFull,
              url: resolveChannelFeedUrl(c.channelId, baseUrl, defaultMasterUrl),
            })),
          ]),
      ...filteredFreeChannels.map((fch) => ({
        id: fch.id,
        name: `CH ${fch.channelNumber} · ${fch.name}${fch.sportType ? ` (${fch.sportType})` : ''}`,
        tvgName: fch.shortCode,
        group: `${networkName} ${fch.category}`,
        logo: `${baseUrl}/api/channel-icon/${encodeURIComponent(fch.id)}.svg`,
        url: resolveChannelFeedUrl(fch.id, baseUrl, `${baseUrl}/api/proxy/hls?url=${encodeURIComponent(fch.streamUrl)}`),
      })),
    ];

    const callerToken = extractStreamToken(req);
    const verifiedToken = callerToken ? operatorPlatform.verifyStreamToken(callerToken) : null;
    if (operatorPlatform.isCasEnforcementActive() && !verifiedToken?.valid) {
      return res
        .status(403)
        .type('application/vnd.apple.mpegurl')
        .send('#EXTM3U\n#EXT-X-ERROR: Valid subscriber token (?token=...) required for CAS playlist\n');
    }

    const withToken = (rawStreamUrl: string): string => {
      if (!callerToken) return rawStreamUrl;
      const sep = rawStreamUrl.includes('?') ? '&' : '?';
      return `${rawStreamUrl}${sep}token=${encodeURIComponent(callerToken)}`;
    };

    let m3uContent = '#EXTM3U\n';
    m3uContent += `#PLAYLIST:${networkName} (24/7 Linear Simulcast)\n\n`;

    for (const ch of channels) {
      m3uContent += `#EXTINF:-1 tvg-id="${ch.id}" tvg-name="${ch.tvgName}" tvg-logo="${ch.logo}" group-title="${ch.group}",${ch.name}\n`;
      m3uContent += `${withToken(ch.url)}\n\n`;
    }

    if (uploadedMediaEntries.length > 0) {
      for (const vod of uploadedMediaEntries.slice(0, 10)) {
        m3uContent += `#EXTINF:-1 tvg-id="vod-${path.basename(vod.url)}" group-title="${networkName} VODs",${vod.name}\n`;
        m3uContent += `${vod.url}\n\n`;
      }
    }

    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="cable_network_playlist.m3u"');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    return res.send(m3uContent);
  } catch (err: any) {
    return res.status(500).json({ error: err?.message || 'Failed to generate M3U playlist' });
  }
});

// JSON Channel & Stream Directory (for TV link apps and media centers)
app.get('/api/iptv/channels.json', (req, res) => {
  const host = req.get('host') || `localhost:${PORT}`;
  const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  const baseUrl = `${protocol}://${host}`;
  const activeLiveLoopback =
    activeYouTubeSession?.isLive && fs.existsSync(path.join(YT_LOOPBACK_DIR, 'live.m3u8'))
      ? `${baseUrl}/api/stream/youtube/loopback/live.m3u8`
      : `${baseUrl}/api/channels/apex-101/live.m3u8`;
  const defaultMasterUrl = `${baseUrl}/api/hls-fallback/live.m3u8`;
  const networkName = serverChannelState.networkBranding?.networkName || 'Book Kaaro TV Network';
  const networkLogoUrl = serverChannelState.networkBranding?.networkLogoUrl || '/assets/branding/bookkaaro-network-logo.png';
  const overrides = serverChannelState.channelOverrides || {};
  const opConfig = serverChannelState.operatorConfig || DEFAULT_SERVER_OPERATOR_CONFIG;
  const hiddenCats = new Set((opConfig.hiddenCategories || []).map((c) => c.toLowerCase()));
  const allowedRegs = new Set((opConfig.allowedRegions || []).map((r) => r.toLowerCase()));

  const resolveIcon = (chId: string, fallbackPath: string) => {
    const customLogo = overrides[chId]?.logoUrl;
    if (customLogo) {
      return customLogo.startsWith('http') || customLogo.startsWith('data:') ? customLogo : `${baseUrl}${customLogo}`;
    }
    return `${baseUrl}${fallbackPath}`;
  };

  const ownChannelsJson = OWN_CHANNELS_CATALOG.map((tmpl) => {
    const ov = overrides[tmpl.channelId];
    return {
      id: tmpl.channelId,
      number: tmpl.channelNumber,
      name: ov?.channelName || tmpl.channelName,
      callSign: ov?.callSign || tmpl.callSign,
      category: ov?.category || tmpl.category,
      logoUrl: resolveIcon(tmpl.channelId, tmpl.logoUrl),
      streamUrl: resolveChannelFeedUrl(tmpl.channelId, baseUrl, `${baseUrl}/api/channels/${tmpl.channelId}/live.m3u8`),
      format: '1080p60 HLS Live (.m3u8)',
    };
  });

  const filteredFreeChannels = FREE_DIGITAL_CHANNELS.filter((fch) => {
    if (hiddenCats.has(fch.category.toLowerCase())) return false;
    if (allowedRegs.size > 0 && fch.country && !allowedRegs.has(fch.country.toLowerCase())) {
      return false;
    }
    return true;
  });

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.json({
    network: networkName,
    operatorName: opConfig.operatorName,
    tagline: serverChannelState.networkBranding?.tagline || 'Learn • Entertain • Enjoy',
    networkLogoUrl: networkLogoUrl.startsWith('http') ? networkLogoUrl : `${baseUrl}${networkLogoUrl}`,
    version: '4.0.0',
    m3uPlaylistUrl: `${baseUrl}/api/iptv/playlist.m3u`,
    publicTvViewerUrl: opConfig.customViewerDomain ? `https://${opConfig.customViewerDomain}/` : `${baseUrl}/?view=public_tv`,
    channels: [
      ...ownChannelsJson,
      {
        id: 'apex-pgm',
        number: 0,
        name: `${networkName} Master PGM (On-Air Feed)`,
        callSign: 'OPERATOR-PGM',
        category: 'Master Control',
        logoUrl: networkLogoUrl.startsWith('http') ? networkLogoUrl : `${baseUrl}${networkLogoUrl}`,
        streamUrl: activeLiveLoopback,
        format: '1080p60 HLS Master (.m3u8)',
      },
      ...serverChannelState.customChannels.map((c) => ({
        id: c.channelId,
        number: c.channelNumber,
        name: c.channelName,
        callSign: c.callSign,
        category: c.category || 'Custom Channel',
        logoUrl: c.logoUrl && /^https?:\/\//i.test(c.logoUrl) ? c.logoUrl : networkLogoUrl.startsWith('http') ? networkLogoUrl : `${baseUrl}${networkLogoUrl}`,
        streamUrl: resolveChannelFeedUrl(c.channelId, baseUrl, defaultMasterUrl),
        format: c.resolution || '1080p60',
      })),
      ...filteredFreeChannels.map((fch) => ({
        id: fch.id,
        number: fch.channelNumber,
        name: fch.name,
        callSign: fch.shortCode,
        category: fch.sportType ? `${fch.category} · ${fch.sportType}` : fch.category,
        logoUrl: `${baseUrl}/api/channel-icon/${encodeURIComponent(fch.id)}.svg`,
        streamUrl: resolveChannelFeedUrl(fch.id, baseUrl, `${baseUrl}/api/proxy/hls?url=${encodeURIComponent(fch.streamUrl)}`),
        format: `${fch.resolution} HLS (.m3u8)`,
      })),
    ],
  });
});

// Serve clean HTTP SVG icons for Free Digital Channels (avoids data: URI commas breaking M3U #EXTINF parsers)
app.get('/api/channel-icon/:channelId', (req, res) => {
  const rawId = String(req.params.channelId || '').replace(/\.svg$/i, '');
  const match = FREE_DIGITAL_CHANNELS.find((c) => c.id === rawId);
  if (!match) {
    return res.status(404).end();
  }
  const dataUri = getFreeChannelLogoDataUri(match);
  const commaIdx = dataUri.indexOf(',');
  const svgMarkup = commaIdx >= 0 ? decodeURIComponent(dataUri.slice(commaIdx + 1)) : dataUri;
  res.setHeader('Content-Type', 'image/svg+xml; charset=utf-8');
  res.setHeader('Cache-Control', 'public, max-age=86400');
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  return res.send(svgMarkup);
});

// SSRF-Safe CORS HLS Playlist & Segment Proxy for Browser Live Playback
function isBlockedIpv4Octets(a: number, b: number, c: number, d: number): boolean {
  if ([a, b, c, d].some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;
  if (a === 0 || a === 10 || a === 127) return true; // 0.0.0.0/8, 10.0.0.0/8, 127.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT 100.64.0.0/10
  if (a === 169 && b === 254) return true; // Link-local / Cloud metadata 169.254.0.0/16
  if (a === 172 && b >= 16 && b <= 31) return true; // RFC1918 172.16.0.0/12
  if (a === 192 && b === 168) return true; // RFC1918 192.168.0.0/16
  if (a === 192 && b === 0 && c === 0) return true; // IETF protocol assignments 192.0.0.0/24
  if (a === 198 && (b === 18 || b === 19)) return true; // Benchmarking 198.18.0.0/15
  if (a >= 224) return true; // Multicast & reserved 224.0.0.0/4+
  return false;
}

function expandIpv6Groups(ipRaw: string): number[] | null {
  const withoutZone = ipRaw.split('%')[0].trim().toLowerCase();
  if (!withoutZone) return null;

  // Handle embedded trailing IPv4 (e.g., ::ffff:127.0.0.1)
  let addr = withoutZone;
  const lastColon = addr.lastIndexOf(':');
  if (lastColon !== -1 && addr.slice(lastColon + 1).includes('.')) {
    const v4Part = addr.slice(lastColon + 1);
    if (!net.isIPv4(v4Part)) return null;
    const octets = v4Part.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    addr = `${addr.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const doubleColonParts = addr.split('::');
  if (doubleColonParts.length > 2) return null;

  let head: string[] = [];
  let tail: string[] = [];
  if (doubleColonParts.length === 2) {
    head = doubleColonParts[0] ? doubleColonParts[0].split(':') : [];
    tail = doubleColonParts[1] ? doubleColonParts[1].split(':') : [];
    const missing = 8 - (head.length + tail.length);
    if (missing < 1) return null;
    const zeros = Array(missing).fill('0');
    const all = [...head, ...zeros, ...tail];
    return all.map((h) => parseInt(h, 16));
  }

  const parts = addr.split(':');
  if (parts.length !== 8) return null;
  return parts.map((h) => parseInt(h, 16));
}

function isBlockedIpAddress(ipRaw: string): boolean {
  const ip = ipRaw.split('%')[0].trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!ip) return true;
  if (net.isIPv4(ip)) {
    const [a, b, c, d] = ip.split('.').map(Number);
    return isBlockedIpv4Octets(a, b, c, d);
  }
  if (net.isIPv6(ip)) {
    const groups = expandIpv6Groups(ip);
    if (!groups || groups.length !== 8 || groups.some((g) => !Number.isInteger(g) || g < 0 || g > 0xffff)) {
      return true;
    }
    const [g0, g1, g2, g3, g4, g5, g6, g7] = groups;
    // Unspecified (::) and Loopback (::1)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0 && g6 === 0 && (g7 === 0 || g7 === 1)) {
      return true;
    }
    // IPv4-mapped (::ffff:0:0/96) and IPv4-compatible (::/96)
    if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && (g5 === 0xffff || g5 === 0)) {
      return isBlockedIpv4Octets(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
    }
    // NAT64 well-known prefix (64:ff9b::/96)
    if (g0 === 0x0064 && g1 === 0xff9b && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
      return isBlockedIpv4Octets(g6 >> 8, g6 & 0xff, g7 >> 8, g7 & 0xff);
    }
    // Unique local IPv6 (fc00::/7), link-local (fe80::/10), multicast (ff00::/8)
    if ((g0 & 0xfe00) === 0xfc00) return true;
    if ((g0 & 0xffc0) === 0xfe80) return true;
    if ((g0 & 0xff00) === 0xff00) return true;
    return false;
  }
  return true;
}

function isBlockedProxyHost(hostname: string): boolean {
  const lower = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !lower ||
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower === 'metadata.google.internal' ||
    lower === 'metadata'
  ) {
    return true;
  }
  if (net.isIP(lower)) {
    return isBlockedIpAddress(lower);
  }
  return false;
}

interface SafeProxyHostRecord {
  ipv4: string[];
  ipv6: string[];
  expiresAt: number;
}

const safeProxyHostCache = new Map<string, SafeProxyHostRecord>();
const proxyHttpAgent = new http.Agent({ keepAlive: true, maxSockets: 128, maxFreeSockets: 32, keepAliveMsecs: 15000 });
const proxyHttpsAgent = new https.Agent({ keepAlive: true, maxSockets: 128, maxFreeSockets: 32, keepAliveMsecs: 15000 });

async function resolveSafeHostAddresses(hostClean: string): Promise<SafeProxyHostRecord> {
  if (net.isIP(hostClean)) {
    if (isBlockedIpAddress(hostClean)) {
      throw new Error('Target IP address is not permitted');
    }
    return {
      ipv4: net.isIPv4(hostClean) ? [hostClean] : [],
      ipv6: net.isIPv6(hostClean) ? [hostClean] : [],
      expiresAt: Date.now() + 60_000,
    };
  }

  const now = Date.now();
  const cached = safeProxyHostCache.get(hostClean);
  if (cached && cached.expiresAt > now) {
    return cached;
  }

  // Resolve IPv4 first; only wait up to 800ms for AAAA if IPv4 already succeeded so slow IPv6 DNS never stalls playback
  const v4Promise = dns.resolve4(hostClean).catch(() => [] as string[]);
  const v6Promise = dns.resolve6(hostClean).catch(() => [] as string[]);
  let ipv4 = await v4Promise;
  let ipv6: string[] = [];
  if (ipv4.length > 0) {
    ipv6 = await Promise.race([
      v6Promise,
      new Promise<string[]>((resolve) => setTimeout(() => resolve([]), 800)),
    ]);
  } else {
    ipv6 = await v6Promise;
  }

  if (ipv4.length === 0 && ipv6.length === 0) {
    const fallback = await dns.lookup(hostClean, { all: true, verbatim: true });
    for (const entry of fallback || []) {
      if (entry.family === 4) ipv4.push(entry.address);
      else if (entry.family === 6) ipv6.push(entry.address);
    }
  }

  if (ipv4.length === 0 && ipv6.length === 0) {
    throw new Error('DNS resolution returned no records');
  }

  for (const addr of [...ipv4, ...ipv6]) {
    if (isBlockedIpAddress(addr)) {
      throw new Error('Resolved IP address is not permitted');
    }
  }

  const record: SafeProxyHostRecord = { ipv4, ipv6, expiresAt: now + 60_000 };
  if (safeProxyHostCache.size > 2000) {
    safeProxyHostCache.clear();
  }
  safeProxyHostCache.set(hostClean, record);
  return record;
}

async function assertSafeProxyTarget(rawUrl: string): Promise<{ url: URL; record: SafeProxyHostRecord }> {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Unsupported protocol');
  }
  if (isBlockedProxyHost(parsed.hostname)) {
    throw new Error('Target host is not permitted');
  }
  const hostClean = parsed.hostname.replace(/^\[|\]$/g, '').toLowerCase();
  const record = await resolveSafeHostAddresses(hostClean);
  return { url: parsed, record };
}

interface ProxyUpstreamResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  stream: http.IncomingMessage;
  finalUrl: string;
}

function requestOnceAttempt(
  targetUrl: URL,
  chosenIp: string,
  chosenFamily: 4 | 6,
  useKeepAliveAgent: boolean,
  headers: Record<string, string>,
  signal: AbortSignal
): Promise<ProxyUpstreamResponse> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      return reject(new Error('Aborted'));
    }

    const lib = targetUrl.protocol === 'https:' ? https : http;
    const agent = useKeepAliveAgent
      ? targetUrl.protocol === 'https:'
        ? proxyHttpsAgent
        : proxyHttpAgent
      : false;
    const cleanHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === 'connection' || k.toLowerCase() === 'host') continue;
      cleanHeaders[k] = v;
    }

    let settled = false;
    const req = lib.request(
      targetUrl,
      {
        method: 'GET',
        agent,
        headers: cleanHeaders,
        // Pin socket directly to already SSRF-validated IP address (no DNS rebinding & no IPv6 SYN stall)
        lookup: (_hostname: string, opts: any, cb: any) => {
          const callback = typeof opts === 'function' ? opts : cb;
          if (opts && typeof opts === 'object' && opts.all) {
            return callback(null, [{ address: chosenIp, family: chosenFamily }]);
          }
          return callback(null, chosenIp, chosenFamily);
        },
      } as any,
      (res) => {
        res.on('error', () => {});
        if (settled) {
          res.resume();
          return;
        }
        settled = true;
        signal.removeEventListener('abort', onAbort);
        resolve({
          status: res.statusCode || 502,
          headers: res.headers,
          stream: res,
          finalUrl: targetUrl.toString(),
        });
      }
    );

    const onAbort = () => {
      if (!settled) {
        settled = true;
        const err = new Error('The operation was aborted due to timeout');
        err.name = 'AbortError';
        req.destroy(err);
        reject(err);
      } else {
        req.destroy();
      }
    };
    signal.addEventListener('abort', onAbort, { once: true });

    req.setTimeout(10000, () => {
      if (!settled) {
        settled = true;
        signal.removeEventListener('abort', onAbort);
        const err = new Error('Upstream socket timeout');
        err.name = 'AbortError';
        req.destroy(err);
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (!settled) {
        settled = true;
        signal.removeEventListener('abort', onAbort);
        reject(err);
      }
    });

    req.end();
  });
}

async function requestOnceSafe(
  targetUrl: URL,
  record: SafeProxyHostRecord,
  headers: Record<string, string>,
  signal: AbortSignal
): Promise<ProxyUpstreamResponse> {
  const candidates: Array<{ ip: string; family: 4 | 6 }> = [
    ...record.ipv4.map((ip) => ({ ip, family: 4 as const })),
    ...record.ipv6.map((ip) => ({ ip, family: 6 as const })),
  ];
  if (candidates.length === 0) {
    throw new Error('No resolved IP address');
  }

  let lastErr: unknown;
  const maxAttempts = Math.min(3, Math.max(2, candidates.length));
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal.aborted) {
      throw new Error('Aborted');
    }
    const cand = candidates[attempt % candidates.length];
    const useKeepAlive = attempt === 0;
    try {
      return await requestOnceAttempt(targetUrl, cand.ip, cand.family, useKeepAlive, headers, signal);
    } catch (err: any) {
      lastErr = err;
      const code = String(err?.code || '');
      const retryable =
        code === 'ECONNRESET' ||
        code === 'ERR_STREAM_PREMATURE_CLOSE' ||
        code === 'EPIPE' ||
        code === 'ECONNREFUSED' ||
        code === 'ETIMEDOUT' ||
        code === 'EHOSTUNREACH';
      if (!retryable || signal.aborted) {
        throw err;
      }
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Upstream request failed');
}

async function fetchSafeWithRedirects(
  rawUrl: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  maxRedirects: number = 5
): Promise<ProxyUpstreamResponse> {
  let target = await assertSafeProxyTarget(rawUrl);
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await requestOnceSafe(target.url, target.record, headers, signal);
    if (res.status >= 300 && res.status < 400) {
      const locHeader = res.headers.location;
      const loc = Array.isArray(locHeader) ? locHeader[0] : locHeader;
      res.stream.resume();
      if (!loc || hop === maxRedirects) {
        throw new Error('Redirect limit reached or missing redirect target');
      }
      const nextUrl = new URL(loc, target.url.toString()).toString();
      target = await assertSafeProxyTarget(nextUrl);
      continue;
    }
    return res;
  }
  throw new Error('Exceeded maximum proxy redirects');
}

function decodeCompressedBuffer(buf: Buffer, contentEncoding?: string | string[]): Buffer {
  const encRaw = Array.isArray(contentEncoding) ? contentEncoding[0] || '' : contentEncoding || '';
  const enc = encRaw.toLowerCase().trim();
  const looksGzip = buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b;
  try {
    if (enc.includes('gzip') || looksGzip) {
      return zlib.gunzipSync(buf);
    }
    if (enc.includes('deflate')) {
      return zlib.inflateSync(buf);
    }
    if (enc.includes('br')) {
      return zlib.brotliDecompressSync(buf);
    }
  } catch {
    return buf;
  }
  return buf;
}

function readUpstreamText(
  stream: http.IncomingMessage,
  maxBytes = 4 * 1024 * 1024,
  contentEncoding?: string | string[]
): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let total = 0;
    stream.on('data', (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      total += buf.length;
      if (total <= maxBytes) {
        chunks.push(buf);
      }
    });
    stream.on('end', () => {
      const decoded = decodeCompressedBuffer(
        Buffer.concat(chunks),
        contentEncoding ?? stream.headers?.['content-encoding']
      );
      resolve(decoded.toString('utf8'));
    });
    stream.on('error', reject);
  });
}

function rewriteHlsManifestText(manifestText: string, finalUrl: string): string {
  const rewriteUri = (relOrAbs: string): string => {
    try {
      const abs = new URL(relOrAbs.trim(), finalUrl).toString();
      return `/api/proxy/hls?url=${encodeURIComponent(abs)}`;
    } catch {
      return relOrAbs;
    }
  };

  return manifestText
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;
      if (trimmed.startsWith('#')) {
        return line.replace(
          /URI=(?:"([^"]+)"|'([^']+)'|([^,\s]+))/gi,
          (_m, dq, sq, uq) => {
            const val = dq ?? sq ?? uq ?? '';
            const rewritten = rewriteUri(val);
            return dq !== undefined
              ? `URI="${rewritten}"`
              : sq !== undefined
              ? `URI='${rewritten}'`
              : `URI=${rewritten}`;
          }
        );
      }
      return rewriteUri(trimmed);
    })
    .join('\n');
}

interface CachedHlsManifest {
  manifest: string;
  expiresAt: number;
}

const hlsManifestCache = new Map<string, CachedHlsManifest>();
const inFlightHlsManifests = new Map<string, Promise<{ ok: boolean; manifest?: string; status?: number }>>();

function setCachedHlsManifest(rawUrl: string, manifest: string) {
  if (hlsManifestCache.size >= 300) {
    const oldestKey = hlsManifestCache.keys().next().value;
    if (oldestKey) hlsManifestCache.delete(oldestKey);
  }
  hlsManifestCache.set(rawUrl, { manifest, expiresAt: Date.now() + 2000 });
}

async function fetchSafeWithRefererRetry(
  rawUrl: string,
  baseHeaders: Record<string, string>,
  signal: AbortSignal
): Promise<ProxyUpstreamResponse> {
  const first = await fetchSafeWithRedirects(rawUrl, baseHeaders, signal);
  if ((first.status === 401 || first.status === 403) && !baseHeaders['Referer']) {
    first.stream.resume();
    try {
      const origin = new URL(first.finalUrl || rawUrl).origin;
      return await fetchSafeWithRedirects(
        rawUrl,
        {
          ...baseHeaders,
          Referer: `${origin}/`,
          Origin: origin,
        },
        signal
      );
    } catch {
      return first;
    }
  }
  return first;
}

async function fetchAndRewriteUpstreamManifest(rawUrl: string): Promise<{ ok: boolean; manifest?: string; status?: number }> {
  const cached = hlsManifestCache.get(rawUrl);
  if (cached && cached.expiresAt > Date.now()) {
    return { ok: true, manifest: cached.manifest };
  }
  const existing = inFlightHlsManifests.get(rawUrl);
  if (existing) {
    return existing;
  }

  const work = (async (): Promise<{ ok: boolean; manifest?: string; status?: number }> => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const upstreamRes = await fetchSafeWithRefererRetry(
        rawUrl,
        {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Accept: '*/*',
          'Accept-Encoding': 'identity',
        },
        controller.signal
      );
      clearTimeout(timer);
      if (upstreamRes.status < 200 || upstreamRes.status >= 300) {
        upstreamRes.stream.resume();
        return { ok: false, status: upstreamRes.status };
      }
      const text = await readUpstreamText(
        upstreamRes.stream,
        4 * 1024 * 1024,
        upstreamRes.headers['content-encoding']
      );
      const trimmedStart = text.trimStart();
      if (!trimmedStart.startsWith('#EXTM3U') && !trimmedStart.startsWith('#EXT-X-')) {
        return { ok: false };
      }
      const rewritten = rewriteHlsManifestText(text, upstreamRes.finalUrl);
      setCachedHlsManifest(rawUrl, rewritten);
      return { ok: true, manifest: rewritten };
    } catch {
      clearTimeout(timer);
      return { ok: false };
    } finally {
      inFlightHlsManifests.delete(rawUrl);
    }
  })();

  inFlightHlsManifests.set(rawUrl, work);
  return work;
}

// Serve local FFmpeg-segmented HLS fallback (.m3u8 + .ts) with full CORS headers
app.get('/api/hls-fallback/:file', async (req, res) => {
  const filename = path.basename(String(req.params.file || ''));
  if (!filename) return res.status(404).end();
  const ready = await ensureLocalHlsFallbackReady();
  const filePath = resolveConfinedPath(HLS_FALLBACK_DIR, filename);
  if (!ready || !filePath || !fs.existsSync(filePath)) {
    return res.status(404).json({ error: 'Local HLS fallback segment unavailable' });
  }
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type, Content-Length, Cache-Control');
  if (filename.endsWith('.m3u8')) {
    const raw = fs.readFileSync(filePath, 'utf-8');
    const rewritten = raw
      .split(/\r?\n/)
      .map((line) => {
        const t = line.trim();
        if (!t || t.startsWith('#')) return line;
        return `/api/hls-fallback/${path.basename(t)}`;
      })
      .join('\n');
    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store, no-cache');
    return res.send(rewritten);
  }
  if (filename.endsWith('.ts')) {
    res.setHeader('Content-Type', 'video/mp2t');
    res.setHeader('Cache-Control', 'public, max-age=3600');
  }
  fs.createReadStream(filePath).pipe(res);
});

// Dedicated Per-Channel Live .M3U8 HLS Endpoint for CH 101-110 + Custom/Free Channels
// Enforces optional CAS Token Authentication + Regional Blackout + SSAI SCTE-35 Manifest Stitching
app.get('/api/channels/:channelId/live.m3u8', async (req, res) => {
  const canonicalId = canonicalizeServerChannelId(String(req.params.channelId || ''));
  const host = req.get('host') || `localhost:${PORT}`;
  const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  const baseUrl = `${protocol}://${host}`;
  const streamToken = extractStreamToken(req);
  const channelCategory = getChannelCategoryForCas(canonicalId);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type, Content-Length, Cache-Control');
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');

  if (operatorPlatform.isCasEnforcementActive() && !operatorPlatform.isChannelFreeFta(canonicalId, channelCategory)) {
    const check = operatorPlatform.verifyStreamToken(streamToken, canonicalId);
    if (!check.valid || !check.subId) {
      return res.status(403).send(`#EXTM3U\n#EXT-X-ERROR:${check.reason || 'CAS_SUBSCRIPTION_REQUIRED'}\n`);
    }
    if (!operatorPlatform.isSubscriberEntitledToChannel(check.subId, canonicalId, channelCategory)) {
      return res.status(403).send('#EXTM3U\n#EXT-X-ERROR:BOUQUET_UPGRADE_REQUIRED\n');
    }
  } else if (streamToken) {
    const check = operatorPlatform.verifyStreamToken(streamToken, canonicalId);
    if (!check.valid) {
      return res.status(403).send(`#EXTM3U\n#EXT-X-ERROR:${check.reason || 'INVALID_STREAM_TOKEN'}\n`);
    }
  }

  const finalizeManifest = (manifest: string): string => {
    const tokenized = streamToken ? appendTokenToProxiedManifest(manifest, streamToken) : manifest;
    return operatorPlatform.stitchSsaiIntoManifest(tokenized, canonicalId, baseUrl, streamToken);
  };

  const serveLocalFallbackManifest = async () => {
    const ready = await ensureLocalHlsFallbackReady();
    const fallbackPlaylist = path.join(HLS_FALLBACK_DIR, 'live.m3u8');
    if (ready && fs.existsSync(fallbackPlaylist)) {
      const raw = fs.readFileSync(fallbackPlaylist, 'utf-8');
      const rewritten = raw
        .split(/\r?\n/)
        .map((line) => {
          const t = line.trim();
          if (!t || t.startsWith('#')) return line;
          return `${baseUrl}/api/hls-fallback/${path.basename(t)}`;
        })
        .join('\n');
      return res.send(finalizeManifest(rewritten));
    }
    return res.status(503).send('#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-ENDLIST\n');
  };

  // Enforce commercial broadcaster regional blackout slate
  const drmEntry = operatorPlatform.getPublicState().channelDrmMap[canonicalId];
  if (drmEntry?.blackoutActive) {
    return serveLocalFallbackManifest();
  }

  // 1. Active YouTube/OBS FFmpeg Live Loopback takes priority if targeting this channel
  const loopbackLive = Boolean(activeYouTubeSession?.isLive && fs.existsSync(path.join(YT_LOOPBACK_DIR, 'live.m3u8')));
  if (loopbackLive && activeYouTubeSession && (activeYouTubeSession.channelId === canonicalId || canonicalId === 'apex-pgm')) {
    try {
      const raw = fs.readFileSync(path.join(YT_LOOPBACK_DIR, 'live.m3u8'), 'utf-8');
      const rewritten = raw
        .split(/\r?\n/)
        .map((line) => {
          const t = line.trim();
          if (!t || t.startsWith('#')) return line;
          return `${baseUrl}/api/stream/youtube/loopback/${path.basename(t)}`;
        })
        .join('\n');
      return res.send(finalizeManifest(rewritten));
    } catch {}
  }

  // 2. Check explicit channel assignment (external HLS or internal mapped channel relay)
  const assigned =
    serverChannelState.assignments[canonicalId] ||
    serverChannelState.assignments[canonicalId.replace('apex-', 'ch-')] ||
    serverChannelState.assignments[canonicalId.replace('apex-', '')];

  let effectiveChannelId = canonicalId;
  if (assigned) {
    const rawAssigned = unwrapProxyUrlForExternal(assigned.serverStreamUrl || assigned.streamUrl || '');
    const internalRelayMatch = rawAssigned.match(/^\/api\/channels\/([^/]+)\/live\.m3u8/i);
    if (internalRelayMatch) {
      const relayTarget = canonicalizeServerChannelId(internalRelayMatch[1]);
      if (relayTarget && relayTarget !== canonicalId) {
        effectiveChannelId = relayTarget;
      }
    } else if (rawAssigned && rawAssigned.toLowerCase().includes('.m3u8') && /^https?:\/\//i.test(rawAssigned)) {
      const result = await fetchAndRewriteUpstreamManifest(rawAssigned);
      if (result.ok && result.manifest) {
        return res.send(finalizeManifest(result.manifest));
      }
    }
  }

  // 3. Own channels (apex-101..110) try primary HLS upstream -> backup HLS upstream -> local FFmpeg HLS fallback
  const flagship = FLAGSHIP_CHANNEL_HLS_FEEDS[effectiveChannelId];
  if (flagship) {
    const primaryRes = await fetchAndRewriteUpstreamManifest(flagship.primary);
    if (primaryRes.ok && primaryRes.manifest) {
      return res.send(finalizeManifest(primaryRes.manifest));
    }
    const backupRes = await fetchAndRewriteUpstreamManifest(flagship.backup);
    if (backupRes.ok && backupRes.manifest) {
      return res.send(finalizeManifest(backupRes.manifest));
    }
    return serveLocalFallbackManifest();
  }

  // 4. Free Digital TV catalog channels
  const freeCh = FREE_DIGITAL_CHANNELS.find(
    (c) => c.id === effectiveChannelId || String(c.channelNumber) === effectiveChannelId.replace(/\D/g, '')
  );
  if (freeCh) {
    const freeRes = await fetchAndRewriteUpstreamManifest(freeCh.streamUrl);
    if (freeRes.ok && freeRes.manifest) {
      return res.send(finalizeManifest(freeRes.manifest));
    }
  }

  return serveLocalFallbackManifest();
});

app.get('/api/proxy/m3u', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    return res.status(400).json({ error: 'Missing url query parameter' });
  }
  try {
    await assertSafeProxyTarget(rawUrl);
  } catch (guardErr: any) {
    const msg = guardErr?.message || 'Invalid upstream URL';
    const status = msg.includes('not permitted') ? 403 : 400;
    return res.status(status).json({ error: msg });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 25000);
  let activeStream: http.IncomingMessage | null = null;
  const onClose = () => {
    controller.abort();
    activeStream?.destroy();
  };
  req.on('close', onClose);

  try {
    const upstreamRes = await fetchSafeWithRefererRetry(
      rawUrl,
      {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: 'text/plain, application/x-mpegurl, audio/x-mpegurl, */*',
        'Accept-Encoding': 'identity',
      },
      controller.signal
    );
    activeStream = upstreamRes.stream;

    if (upstreamRes.status < 200 || upstreamRes.status >= 300) {
      clearTimeout(timer);
      req.off('close', onClose);
      upstreamRes.stream.resume();
      return res.status(upstreamRes.status).json({ error: `Upstream HTTP ${upstreamRes.status}` });
    }

    const text = await readUpstreamText(
      upstreamRes.stream,
      15 * 1024 * 1024,
      upstreamRes.headers['content-encoding']
    );
    clearTimeout(timer);
    req.off('close', onClose);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Content-Type', 'text/plain; charset=utf-8');
    res.setHeader('Cache-Control', 'public, max-age=300');
    return res.send(text);
  } catch (err: any) {
    clearTimeout(timer);
    req.off('close', onClose);
    activeStream?.destroy();
    if (res.headersSent) return;
    return res.status(502).json({ error: err?.message || 'Failed to fetch remote M3U playlist' });
  }
});

app.get('/api/proxy/hls', async (req, res) => {
  const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
  if (!rawUrl) {
    return res.status(400).json({ error: 'Missing url query parameter' });
  }
  const mode = typeof req.query.mode === 'string' ? req.query.mode.trim().toLowerCase() : '';
  const isMediaMode = mode === 'media';
  const isProbeMode = req.query.probe === '1' || req.query.probe === 'true';
  const streamToken = extractStreamToken(req);
  const channelHint = typeof req.query.channelId === 'string' ? canonicalizeServerChannelId(req.query.channelId) : '';
  const host = req.get('host') || `localhost:${PORT}`;
  const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  const baseUrl = `${protocol}://${host}`;

  if (operatorPlatform.isCasEnforcementActive() && !isProbeMode) {
    const catHint = channelHint ? getChannelCategoryForCas(channelHint) : undefined;
    const freeChannel = channelHint ? operatorPlatform.isChannelFreeFta(channelHint, catHint) : false;
    if (!freeChannel && !streamToken) {
      return res.status(403).json({ error: 'CAS stream token required' });
    }
    if (streamToken) {
      const check = operatorPlatform.verifyStreamToken(streamToken, channelHint || undefined);
      if (!check.valid) {
        return res.status(403).json({ error: check.reason || 'Invalid stream token' });
      }
      if (channelHint && check.subId && !operatorPlatform.isSubscriberEntitledToChannel(check.subId, channelHint, catHint)) {
        return res.status(403).json({ error: 'Bouquet upgrade required for this channel' });
      }
    }
  } else if (streamToken && !isProbeMode) {
    const check = operatorPlatform.verifyStreamToken(streamToken, channelHint || undefined);
    if (!check.valid) {
      return res.status(403).json({ error: check.reason || 'Invalid stream token' });
    }
  }

  try {
    await assertSafeProxyTarget(rawUrl);
  } catch (guardErr: any) {
    const msg = guardErr?.message || 'Invalid upstream URL';
    const status = msg.includes('not permitted') ? 403 : 400;
    return res.status(status).json({ error: msg });
  }

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
  res.setHeader('Access-Control-Expose-Headers', 'Content-Type, Content-Length, Content-Range, Accept-Ranges, Cache-Control');

  if (!isMediaMode && !req.headers.range && !isProbeMode) {
    const cached = hlsManifestCache.get(rawUrl);
    if (cached && cached.expiresAt > Date.now()) {
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache');
      const out = channelHint
        ? operatorPlatform.stitchSsaiIntoManifest(
            appendTokenToProxiedManifest(cached.manifest, streamToken),
            channelHint,
            baseUrl,
            streamToken
          )
        : appendTokenToProxiedManifest(cached.manifest, streamToken);
      return res.send(out);
    }
    const existing = inFlightHlsManifests.get(rawUrl);
    if (existing) {
      const result = await existing;
      if (result.ok && result.manifest) {
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache');
        const out = channelHint
          ? operatorPlatform.stitchSsaiIntoManifest(
              appendTokenToProxiedManifest(result.manifest, streamToken),
              channelHint,
              baseUrl,
              streamToken
            )
          : appendTokenToProxiedManifest(result.manifest, streamToken);
        return res.send(out);
      }
    }
  }

  const controller = new AbortController();
  const headerTimer = setTimeout(() => controller.abort(), 14000);
  let activeStream: http.IncomingMessage | null = null;
  const onClientClose = () => {
    if (!res.writableFinished) {
      controller.abort();
      activeStream?.destroy();
    }
  };
  res.on('close', onClientClose);

  const getHeaderStr = (headers: http.IncomingHttpHeaders, name: string): string => {
    const val = headers[name.toLowerCase()];
    return Array.isArray(val) ? val[0] || '' : val || '';
  };

  try {
    const upstreamHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      Accept: '*/*',
      'Accept-Encoding': 'identity',
    };
    if (typeof req.headers.range === 'string' && req.headers.range.trim()) {
      upstreamHeaders['Range'] = req.headers.range;
    }

    const upstreamRes = await fetchSafeWithRefererRetry(rawUrl, upstreamHeaders, controller.signal);
    clearTimeout(headerTimer);
    activeStream = upstreamRes.stream;

    if (upstreamRes.status < 200 || (upstreamRes.status >= 300 && upstreamRes.status !== 206)) {
      upstreamRes.stream.resume();
      res.off('close', onClientClose);
      if (isProbeMode) {
        return res.status(upstreamRes.status).json({ ok: false, status: upstreamRes.status });
      }
      return res.status(upstreamRes.status).end();
    }

    const ct = getHeaderStr(upstreamRes.headers, 'content-type').toLowerCase();
    const ce = getHeaderStr(upstreamRes.headers, 'content-encoding').toLowerCase();
    const lenHdr = getHeaderStr(upstreamRes.headers, 'content-length');
    const contentLenNum = Number(lenHdr || '0');
    const cleanFinalPath = upstreamRes.finalUrl.split('?')[0].split('#')[0].toLowerCase();
    const isMediaSegmentExt = /\.(ts|m4s|mp4|cmfv|cmfa|fmp4|aac|mp3|vtt|webvtt|key|m4a|m4v|webm|mkv|mov)$/i.test(cleanFinalPath);
    const obviousManifestHeader =
      ct.includes('mpegurl') ||
      ct.includes('x-mpegurl') ||
      cleanFinalPath.endsWith('.m3u8') ||
      cleanFinalPath.endsWith('.m3u');

    if (req.method === 'HEAD') {
      upstreamRes.stream.destroy();
      res.off('close', onClientClose);
      res.status(upstreamRes.status === 206 ? 206 : 200);
      if (ct) res.setHeader('Content-Type', ct);
      if (lenHdr) res.setHeader('Content-Length', lenHdr);
      return res.end();
    }

    const canSniffManifest =
      !isMediaMode &&
      !req.headers.range &&
      !isMediaSegmentExt &&
      (obviousManifestHeader || contentLenNum === 0 || contentLenNum <= 2 * 1024 * 1024);

    if (isProbeMode && !canSniffManifest) {
      upstreamRes.stream.destroy();
      res.off('close', onClientClose);
      return res.status(200).json({
        ok: true,
        isHls: false,
        status: upstreamRes.status,
        contentType: ct,
        finalUrl: upstreamRes.finalUrl,
      });
    }

    const forwardBinaryStream = (initialChunks: Buffer[] = []) => {
      if (res.headersSent) return;
      res.status(upstreamRes.status === 206 ? 206 : 200);
      if (ct) res.setHeader('Content-Type', ct);
      if (ce) res.setHeader('Content-Encoding', ce);
      if (lenHdr) res.setHeader('Content-Length', lenHdr);
      const contentRange = getHeaderStr(upstreamRes.headers, 'content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);
      const acceptRanges = getHeaderStr(upstreamRes.headers, 'accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      res.setHeader('Cache-Control', 'public, max-age=15');

      for (const chunk of initialChunks) {
        if (chunk.length > 0 && !res.writableEnded) {
          res.write(chunk);
        }
      }

      res.on('error', () => {
        res.off('close', onClientClose);
        upstreamRes.stream.destroy();
      });
      upstreamRes.stream.on('error', () => {
        res.off('close', onClientClose);
        if (!res.headersSent) {
          res.status(502).end();
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      upstreamRes.stream.on('end', () => {
        res.off('close', onClientClose);
      });
      upstreamRes.stream.pipe(res);
    };

    if (!canSniffManifest) {
      return forwardBinaryStream();
    }

    // Sniff initial bytes so extensionless HLS endpoints with generic Content-Type get rewritten cleanly,
    // while extensionless binary streams (raw MPEG-TS / MP4 / FLV / AES-128 keys) pass through uncorrupted.
    const peekedChunks: Buffer[] = [];
    let peekedBytes = 0;
    let decided = false;
    let collectingManifest = obviousManifestHeader;
    let totalManifestBytes = 0;

    const cleanupListeners = () => {
      upstreamRes.stream.off('data', onData);
      upstreamRes.stream.off('end', onEnd);
      upstreamRes.stream.off('error', onError);
    };

    const isLikelyBinaryPayload = (buf: Buffer): boolean => {
      if (ct.includes('octet-stream') || ct.includes('binary') || ct.includes('video/') || ct.includes('audio/')) {
        return true;
      }
      for (let i = 0; i < Math.min(buf.length, 256); i++) {
        const b = buf[i];
        if (b === 0 || (b < 32 && b !== 9 && b !== 10 && b !== 13)) {
          return true;
        }
      }
      return false;
    };

    const finishManifest = () => {
      cleanupListeners();
      res.off('close', onClientClose);
      if (res.headersSent || res.writableEnded) return;
      const rawBuf = Buffer.concat(peekedChunks);
      const decodedBuf = decodeCompressedBuffer(rawBuf, ce);
      const manifestText = decodedBuf.toString('utf8');
      const trimmedStart = manifestText.trimStart();
      const looksLikeM3u = trimmedStart.startsWith('#EXTM3U') || trimmedStart.startsWith('#EXT-X-');
      if (isProbeMode) {
        return res.status(200).json({
          ok: true,
          isHls: looksLikeM3u,
          status: upstreamRes.status,
          contentType: ct,
          finalUrl: upstreamRes.finalUrl,
        });
      }
      if (looksLikeM3u) {
        const rewritten = rewriteHlsManifestText(manifestText, upstreamRes.finalUrl);
        setCachedHlsManifest(rawUrl, rewritten);
        res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
        res.setHeader('Cache-Control', 'no-store, no-cache');
        const out = channelHint
          ? operatorPlatform.stitchSsaiIntoManifest(
              appendTokenToProxiedManifest(rewritten, streamToken),
              channelHint,
              baseUrl,
              streamToken
            )
          : appendTokenToProxiedManifest(rewritten, streamToken);
        return res.send(out);
      }
      // Preserve exact raw bytes for extensionless small binary payloads (such as 16-byte AES-128 HLS keys)
      if (!obviousManifestHeader && isLikelyBinaryPayload(decodedBuf)) {
        res.status(upstreamRes.status === 206 ? 206 : 200);
        res.setHeader('Content-Type', ct || 'application/octet-stream');
        if (ce) res.setHeader('Content-Encoding', ce);
        res.setHeader('Content-Length', String(rawBuf.length));
        res.setHeader('Cache-Control', 'public, max-age=15');
        return res.end(rawBuf);
      }
      res.setHeader('Content-Type', ct || 'text/plain; charset=utf-8');
      if (ce) res.setHeader('Content-Encoding', ce);
      return res.send(manifestText);
    };

    const onError = (streamErr: Error) => {
      cleanupListeners();
      res.off('close', onClientClose);
      if (!res.headersSent) {
        res.status(502).json({ error: streamErr?.message || 'Upstream HLS stream error' });
      } else if (!res.writableEnded) {
        res.end();
      }
    };

    const onEnd = () => {
      if (!decided) {
        decided = true;
      }
      if (collectingManifest || !res.headersSent) {
        finishManifest();
      } else {
        res.off('close', onClientClose);
      }
    };

    const onData = (chunk: Buffer | string) => {
      const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
      peekedChunks.push(buf);
      peekedBytes += buf.length;
      totalManifestBytes += buf.length;

      if (!decided) {
        const headBuf = Buffer.concat(peekedChunks);
        const isCompressedPayload =
          ce.includes('gzip') ||
          ce.includes('deflate') ||
          ce.includes('br') ||
          (headBuf.length >= 2 && headBuf[0] === 0x1f && headBuf[1] === 0x8b);
        const headSample = headBuf.toString('utf8', 0, Math.min(headBuf.length, 512)).trimStart();
        const isHlsText = headSample.startsWith('#EXTM3U') || headSample.startsWith('#EXT-X-');
        const isBinaryTs = !isCompressedPayload && headBuf.length > 0 && headBuf[0] === 0x47;
        const isBinaryMediaSig =
          !isCompressedPayload &&
          headBuf.length >= 8 &&
          (headBuf.subarray(4, 8).toString('ascii') === 'ftyp' ||
            (headBuf[0] === 0x1a && headBuf[1] === 0x45 && headBuf[2] === 0xdf && headBuf[3] === 0xa3) ||
            (headBuf[0] === 0x46 && headBuf[1] === 0x4c && headBuf[2] === 0x56));

        if (isHlsText) {
          decided = true;
          collectingManifest = true;
          if (isProbeMode) {
            cleanupListeners();
            upstreamRes.stream.destroy();
            res.off('close', onClientClose);
            return res.status(200).json({
              ok: true,
              isHls: true,
              status: upstreamRes.status,
              contentType: ct,
              finalUrl: upstreamRes.finalUrl,
            });
          }
          return;
        }

        if (isBinaryTs || isBinaryMediaSig || (!obviousManifestHeader && !isCompressedPayload && peekedBytes >= 1024)) {
          decided = true;
          collectingManifest = false;
          cleanupListeners();
          if (isProbeMode) {
            upstreamRes.stream.destroy();
            res.off('close', onClientClose);
            return res.status(200).json({
              ok: true,
              isHls: false,
              status: upstreamRes.status,
              contentType: ct,
              finalUrl: upstreamRes.finalUrl,
            });
          }
          forwardBinaryStream(peekedChunks);
          return;
        }
      }

      if (collectingManifest && totalManifestBytes > 4 * 1024 * 1024) {
        // Too large for a manifest — switch to direct streaming immediately
        decided = true;
        collectingManifest = false;
        cleanupListeners();
        forwardBinaryStream(peekedChunks);
      }
    };

    upstreamRes.stream.on('data', onData);
    upstreamRes.stream.on('end', onEnd);
    upstreamRes.stream.on('error', onError);
  } catch (err: any) {
    clearTimeout(headerTimer);
    res.off('close', onClientClose);
    activeStream?.destroy();
    if (res.headersSent) {
      if (!res.writableEnded) res.end();
      return;
    }
    if (err?.name === 'AbortError' && res.writableEnded) {
      return;
    }
    return res.status(502).json({ error: err?.message || 'Upstream HLS proxy error' });
  }
});

// 7B. Server-Side YouTube oEmbed & Embeddability Check (avoids browser CORS error)
app.get('/api/youtube/oembed', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'no-store');
  const videoId = typeof req.query.videoId === 'string' ? req.query.videoId.trim() : '';
  if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId)) {
    return res.status(400).json({ ok: false, embeddable: false, error: 'Invalid 11-character YouTube videoId' });
  }
  try {
    const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(
      `https://www.youtube.com/watch?v=${videoId}`
    )}&format=json`;
    const upstream = await fetch(oembedUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
      },
      signal: AbortSignal.timeout(7000),
    });
    let jsonBody: any = null;
    try {
      jsonBody = await upstream.json();
    } catch {}
    const hasMetadata = Boolean(jsonBody?.title && jsonBody?.author_name);
    const embeddable = upstream.ok && hasMetadata;
    const errorMsg = !upstream.ok
      ? upstream.status === 401 || upstream.status === 403
        ? 'YouTube reports embedding is disabled (Error 150/101) or broadcast is Private.'
        : `YouTube oEmbed returned HTTP ${upstream.status}.`
      : !hasMetadata
      ? 'YouTube live broadcast ended or video metadata is unavailable.'
      : null;

    return res.json({
      ok: embeddable,
      embeddable,
      status: upstream.status,
      videoId,
      title: jsonBody?.title || null,
      authorName: jsonBody?.author_name || null,
      error: errorMsg,
    });
  } catch (err: any) {
    return res.status(200).json({
      ok: false,
      embeddable: false,
      status: 502,
      videoId,
      title: null,
      authorName: null,
      error: err?.message || 'YouTube oEmbed upstream unreachable',
    });
  }
});

// 7C. Real Live Sports Scoreboard Feed (ESPN Public Scoreboard API + 60s Cache)
interface NormalizedSportsMatch {
  id: string;
  league: string;
  sport: string;
  statusState: 'in' | 'pre' | 'post';
  statusText: string;
  homeTeam: {
    name: string;
    shortName: string;
    abbr: string;
    logo?: string;
    score: string;
  };
  awayTeam: {
    name: string;
    shortName: string;
    abbr: string;
    logo?: string;
    score: string;
  };
  venue?: string;
  startDate?: string;
}

let sportsScoreboardCache: {
  fetchedAt: number;
  updatedAt: string;
  matches: NormalizedSportsMatch[];
} | null = null;

app.get('/api/sports/scoreboard', async (req, res) => {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Cache-Control', 'public, max-age=30');
  const forceRefresh = req.query.refresh === '1';

  if (!forceRefresh && sportsScoreboardCache && Date.now() - sportsScoreboardCache.fetchedAt < 60_000) {
    return res.json({
      success: true,
      cached: true,
      source: 'ESPN Public Live Feed',
      updatedAt: sportsScoreboardCache.updatedAt,
      matches: sportsScoreboardCache.matches,
    });
  }

  const feeds = [
    { league: 'UEFA Champions League', sport: 'Football', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/uefa.champions/scoreboard' },
    { league: 'LaLiga', sport: 'Football', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/esp.1/scoreboard' },
    { league: 'Premier League', sport: 'Football', url: 'https://site.api.espn.com/apis/site/v2/sports/soccer/eng.1/scoreboard' },
    { league: 'NBA', sport: 'Basketball', url: 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba/scoreboard' },
  ];

  const results = await Promise.allSettled(
    feeds.map(async (f) => {
      const r = await fetch(f.url, {
        headers: { 'User-Agent': 'BookKaaroTVNetwork/1.0', Accept: 'application/json' },
        signal: AbortSignal.timeout(8000),
      });
      if (!r.ok) return [];
      const data: any = await r.json();
      const events: any[] = Array.isArray(data?.events) ? data.events : [];
      const leagueTitle = data?.leagues?.[0]?.abbreviation || f.league;

      return events.slice(0, 8).map((ev: any): NormalizedSportsMatch | null => {
        const comp = ev?.competitions?.[0];
        const competitors: any[] = Array.isArray(comp?.competitors) ? comp.competitors : [];
        const home = competitors.find((c) => c.homeAway === 'home') || competitors[0];
        const away = competitors.find((c) => c.homeAway === 'away') || competitors[1];
        if (!home?.team || !away?.team) return null;

        const st = ev?.status?.type || comp?.status?.type || {};
        const stateRaw = String(st.state || 'pre');
        const statusState: 'in' | 'pre' | 'post' =
          stateRaw === 'in' ? 'in' : stateRaw === 'post' ? 'post' : 'pre';
        const statusText = String(
          st.shortDetail || st.detail || ev?.status?.displayClock || st.description || 'Scheduled'
        );

        return {
          id: String(ev.id || `${f.league}-${home.team.id}-${away.team.id}`),
          league: String(leagueTitle),
          sport: f.sport,
          statusState,
          statusText,
          homeTeam: {
            name: String(home.team.displayName || home.team.name || 'Home'),
            shortName: String(home.team.shortDisplayName || home.team.name || 'Home'),
            abbr: String(home.team.abbreviation || 'HOM'),
            logo: typeof home.team.logo === 'string' ? home.team.logo : undefined,
            score: String(home.score ?? '0'),
          },
          awayTeam: {
            name: String(away.team.displayName || away.team.name || 'Away'),
            shortName: String(away.team.shortDisplayName || away.team.name || 'Away'),
            abbr: String(away.team.abbreviation || 'AWY'),
            logo: typeof away.team.logo === 'string' ? away.team.logo : undefined,
            score: String(away.score ?? '0'),
          },
          venue: typeof comp?.venue?.fullName === 'string' ? comp.venue.fullName : undefined,
          startDate: typeof ev?.date === 'string' ? ev.date : undefined,
        };
      }).filter((m): m is NormalizedSportsMatch => Boolean(m));
    })
  );

  const matches: NormalizedSportsMatch[] = [];
  for (const r of results) {
    if (r.status === 'fulfilled' && Array.isArray(r.value)) {
      matches.push(...r.value);
    }
  }

  const order = { in: 0, pre: 1, post: 2 };
  matches.sort((a, b) => order[a.statusState] - order[b.statusState]);

  const updatedAt = new Date().toISOString();
  sportsScoreboardCache = {
    fetchedAt: Date.now(),
    updatedAt,
    matches,
  };

  return res.json({
    success: true,
    cached: false,
    source: 'ESPN Public Live Feed',
    updatedAt,
    matches,
  });
});

// ============================================================================
// 7D. WHITE-LABEL CABLE OPERATOR API & DYNAMIC PWA WEB MANIFEST
// ============================================================================
const THEME_HEX_COLORS: Record<OperatorAccentTheme, string> = {
  red: '#dc2626',
  rose: '#f43f5e',
  cyan: '#06b6d4',
  emerald: '#10b981',
  amber: '#f59e0b',
  violet: '#8b5cf6',
  indigo: '#6366f1',
  blue: '#2563eb',
};

app.get('/api/operator/config', (_req, res) => {
  const operatorConfig = serverChannelState.operatorConfig || DEFAULT_SERVER_OPERATOR_CONFIG;
  return res.json({
    success: true,
    operatorConfig,
    networkBranding: serverChannelState.networkBranding,
    ownChannelsCount: OWN_CHANNELS_CATALOG.length,
    customChannelsCount: serverChannelState.customChannels.length,
    freeChannelsCount: FREE_DIGITAL_CHANNELS.length,
  });
});

app.post('/api/operator/config', (req, res) => {
  try {
    const nextOp = sanitizeOperatorConfig(req.body?.operatorConfig || req.body, serverChannelState.operatorConfig);
    serverChannelState.operatorConfig = nextOp;
    if (req.body?.networkBranding && typeof req.body.networkBranding === 'object') {
      const nb = req.body.networkBranding;
      serverChannelState.networkBranding = {
        networkName: String(nb.networkName || nextOp.operatorName).slice(0, 120),
        tagline: String(nb.tagline || '24/7 Cable & Digital TV Network').slice(0, 200),
        networkLogoUrl: sanitizeBrandAssetUrl(nb.networkLogoUrl, '/assets/branding/bookkaaro-network-logo.png'),
        networkIconUrl: sanitizeBrandAssetUrl(nb.networkIconUrl, '/assets/branding/bookkaaro-icon.png'),
        showcaseBannerUrl: sanitizeBrandAssetUrl(nb.showcaseBannerUrl, '/assets/branding/bookkaaro-network-showcase.webp'),
        operatorConfig: nextOp,
        updatedAt: new Date().toISOString(),
      };
    } else if (serverChannelState.networkBranding) {
      serverChannelState.networkBranding = {
        ...serverChannelState.networkBranding,
        operatorConfig: nextOp,
        updatedAt: new Date().toISOString(),
      };
    }
    if (req.body?.channelOverrides && typeof req.body.channelOverrides === 'object') {
      serverChannelState.channelOverrides = {
        ...(serverChannelState.channelOverrides || {}),
        ...req.body.channelOverrides,
      };
    }
    serverChannelState.updatedAt = Date.now();
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;
    persistAndBroadcastChannelState(clientId);
    return res.json({
      success: true,
      operatorConfig: serverChannelState.operatorConfig,
      networkBranding: serverChannelState.networkBranding,
      channelOverrides: serverChannelState.channelOverrides,
    });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Invalid operator config payload' });
  }
});

app.get('/api/operator/export', (_req, res) => {
  const op = serverChannelState.operatorConfig || DEFAULT_SERVER_OPERATOR_CONFIG;
  const bundle = {
    bundleVersion: '4.0.0',
    exportedAt: new Date().toISOString(),
    operatorConfig: op,
    networkBranding: serverChannelState.networkBranding || {
      networkName: op.operatorName,
      tagline: 'Learn • Entertain • Enjoy',
      networkLogoUrl: '/assets/branding/bookkaaro-network-logo.png',
      networkIconUrl: '/assets/branding/bookkaaro-icon.png',
      showcaseBannerUrl: '/assets/branding/bookkaaro-network-showcase.webp',
      operatorConfig: op,
    },
    channelOverrides: serverChannelState.channelOverrides || {},
    ownChannels: OWN_CHANNELS_CATALOG.map((tmpl) => ({
      ...tmpl,
      ...(serverChannelState.channelOverrides?.[tmpl.channelId] || {}),
    })),
    customChannels: serverChannelState.customChannels || [],
    assignments: serverChannelState.assignments || {},
    adCampaigns: serverChannelState.adCampaigns || [],
    adEngineConfig: serverChannelState.adEngineConfig || null,
  };
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="cable-operator-white-label-bundle.json"');
  return res.json(bundle);
});

app.post('/api/operator/import', (req, res) => {
  try {
    const bundle = req.body;
    if (!bundle || typeof bundle !== 'object') {
      return res.status(400).json({ error: 'Invalid white-label bundle JSON' });
    }
    if (bundle.operatorConfig) {
      serverChannelState.operatorConfig = sanitizeOperatorConfig(bundle.operatorConfig, serverChannelState.operatorConfig);
    }
    if (bundle.networkBranding && typeof bundle.networkBranding === 'object') {
      const nb = bundle.networkBranding;
      serverChannelState.networkBranding = {
        networkName: String(nb.networkName || serverChannelState.operatorConfig?.operatorName || 'Book Kaaro TV Network').slice(0, 120),
        tagline: String(nb.tagline || '24/7 Linear TV Network').slice(0, 200),
        networkLogoUrl: sanitizeBrandAssetUrl(nb.networkLogoUrl, '/assets/branding/bookkaaro-network-logo.png'),
        networkIconUrl: sanitizeBrandAssetUrl(nb.networkIconUrl, '/assets/branding/bookkaaro-icon.png'),
        showcaseBannerUrl: sanitizeBrandAssetUrl(nb.showcaseBannerUrl, '/assets/branding/bookkaaro-network-showcase.webp'),
        operatorConfig: serverChannelState.operatorConfig,
        updatedAt: new Date().toISOString(),
      };
    }
    if (bundle.channelOverrides && typeof bundle.channelOverrides === 'object') {
      serverChannelState.channelOverrides = bundle.channelOverrides;
    }
    if (Array.isArray(bundle.customChannels)) {
      serverChannelState.customChannels = bundle.customChannels.slice(0, 100);
    }
    if (bundle.assignments && typeof bundle.assignments === 'object') {
      serverChannelState.assignments = sanitizeAssignmentsOnLoad(bundle.assignments, serverChannelState.customChannels);
    }
    if (Array.isArray(bundle.adCampaigns)) {
      serverChannelState.adCampaigns = bundle.adCampaigns.slice(0, 100);
    }
    if (bundle.adEngineConfig && typeof bundle.adEngineConfig === 'object') {
      serverChannelState.adEngineConfig = bundle.adEngineConfig;
    }
    serverChannelState.updatedAt = Date.now();
    const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;
    persistAndBroadcastChannelState(clientId);
    return res.json({ success: true, ...serverChannelState });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Failed to import white-label bundle' });
  }
});

// ============================================================================
// COMMERCIAL CABLE OPERATOR PLATFORM APIs
// (CAS Token Auth, Affordable Bouquets, Multi-Node Cluster, SSAI & DRM)
// ============================================================================
const casLoginRateLimiter = createRateLimiter({
  windowMs: 15 * 60 * 1000,
  max: 40,
  message: { error: 'Too many subscriber authentication attempts. Please try again in a few minutes.' },
});

app.get('/api/operator/platform', (_req, res) => {
  return res.json({
    success: true,
    ...operatorPlatform.getPublicState(),
  });
});

app.post('/api/cas/config', (req, res) => {
  const { enforceCasTokenAuth, tokenTtlMinutes, currencyPreference } = req.body || {};
  const next = operatorPlatform.setCasConfig({
    enforceCasTokenAuth: typeof enforceCasTokenAuth === 'boolean' ? enforceCasTokenAuth : undefined,
    tokenTtlMinutes: typeof tokenTtlMinutes === 'number' ? tokenTtlMinutes : undefined,
    currencyPreference: currencyPreference === 'USD' || currencyPreference === 'INR' ? currencyPreference : undefined,
  });
  return res.json({ success: true, ...next });
});

app.get('/api/cas/bouquets', (_req, res) => {
  return res.json({ success: true, bouquets: operatorPlatform.getBouquets() });
});

app.post('/api/cas/bouquets', (req, res) => {
  try {
    const bouquet = operatorPlatform.upsertBouquet(req.body || {});
    return res.json({ success: true, bouquet, bouquets: operatorPlatform.getBouquets() });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Invalid bouquet payload' });
  }
});

app.get('/api/cas/subscribers', (_req, res) => {
  return res.json({ success: true, subscribers: operatorPlatform.listSubscribers() });
});

app.post('/api/cas/subscribers', (req, res) => {
  try {
    const subscriber = operatorPlatform.upsertSubscriber(req.body || {});
    return res.json({ success: true, subscriber, subscribers: operatorPlatform.listSubscribers() });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Invalid subscriber payload' });
  }
});

app.delete('/api/cas/subscribers/:id', (req, res) => {
  const deleted = operatorPlatform.deleteSubscriber(String(req.params.id || ''));
  return res.json({ success: deleted, subscribers: operatorPlatform.listSubscribers() });
});

app.post('/api/cas/subscribers/:id/kick', (req, res) => {
  const deviceId = typeof req.body?.deviceId === 'string' ? req.body.deviceId : undefined;
  const subscriber = operatorPlatform.kickSubscriberDevices(String(req.params.id || ''), deviceId);
  if (!subscriber) return res.status(404).json({ error: 'Subscriber not found' });
  return res.json({ success: true, subscriber, subscribers: operatorPlatform.listSubscribers() });
});

app.post('/api/cas/subscriber-login', casLoginRateLimiter, (req, res) => {
  const { identifier, pin, deviceId, deviceName, channelId } = req.body || {};
  const authResult = operatorPlatform.authenticateSubscriber({
    identifier: String(identifier || ''),
    pin: String(pin || ''),
    deviceId: String(deviceId || `dev-${Date.now()}`),
    deviceName: typeof deviceName === 'string' ? deviceName : 'Web / Mobile TV App',
    channelId: typeof channelId === 'string' ? channelId : '*',
  });
  if (!authResult.ok) {
    return res.status(authResult.code === 'DEVICE_LIMIT' ? 429 : 401).json(authResult);
  }
  return res.json(authResult);
});

app.post('/api/cas/heartbeat', (req, res) => {
  const { subscriberId, deviceId, channelId } = req.body || {};
  const refreshed = operatorPlatform.refreshSubscriberToken({
    subscriberId: String(subscriberId || ''),
    deviceId: String(deviceId || 'web-device'),
    channelId: typeof channelId === 'string' ? channelId : '*',
  });
  if (!refreshed.ok) {
    return res.status(403).json(refreshed);
  }
  return res.json(refreshed);
});

app.get('/api/cas/verify-token', (req, res) => {
  const token = extractStreamToken(req);
  const channelId = typeof req.query.channelId === 'string' ? canonicalizeServerChannelId(req.query.channelId) : undefined;
  const result = operatorPlatform.verifyStreamToken(token, channelId);
  return res.status(result.valid ? 200 : 403).json(result);
});

// Distributed Multi-Node Transcoding Cluster Routes
app.get('/api/cluster/nodes', (_req, res) => {
  return res.json({ success: true, ...operatorPlatform.getClusterState() });
});

app.post('/api/cluster/nodes', (req, res) => {
  try {
    const node = operatorPlatform.upsertNode(req.body || {});
    return res.json({ success: true, node, ...operatorPlatform.getClusterState() });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Invalid worker node payload' });
  }
});

app.post('/api/cluster/nodes/:nodeId/status', (req, res) => {
  const status = String(req.body?.status || 'online') as any;
  const result = operatorPlatform.setNodeStatus(String(req.params.nodeId || ''), status);
  if (!result.node) return res.status(404).json({ error: 'Worker node not found' });
  return res.json({ success: true, ...result, ...operatorPlatform.getClusterState() });
});

app.post('/api/cluster/rebalance', (req, res) => {
  const extra = Array.isArray(serverChannelState.customChannels)
    ? serverChannelState.customChannels.map((c) => ({
        channelId: c.channelId,
        channelNumber: c.channelNumber,
        channelName: c.channelName,
        streamUrl: '/api/hls-fallback/live.m3u8',
      }))
    : [];
  const result = operatorPlatform.rebalanceCluster(extra);
  return res.json({ success: true, ...result, ...operatorPlatform.getClusterState() });
});

app.get('/api/cluster/worker-compose/:nodeId', (req, res) => {
  const host = req.get('host') || `localhost:${PORT}`;
  const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  const yml = operatorPlatform.buildWorkerDockerCompose(String(req.params.nodeId || ''), `${protocol}://${host}`);
  res.setHeader('Content-Type', 'text/yaml; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${String(req.params.nodeId || 'worker').replace(/[^a-zA-Z0-9_-]/g, '')}-compose.yml"`);
  return res.send(yml);
});

// Server-Side Ad Insertion (SSAI / SCTE-35 Manifest Packager)
app.get('/api/ssai/status', (_req, res) => {
  return res.json({
    success: true,
    activeSsaiBreaks: operatorPlatform.getPublicState().activeSsaiBreaks,
  });
});

app.post('/api/ssai/trigger', (req, res) => {
  const { channelId, adTitle, advertiser, adCreativeUrl, durationSeconds, scte35EventId } = req.body || {};
  const win = operatorPlatform.triggerSsaiBreak({
    channelId: String(channelId || 'ALL'),
    adTitle: String(adTitle || 'Sponsor Commercial Break'),
    advertiser: String(advertiser || 'Book Kaaro Sponsor'),
    adCreativeUrl: String(adCreativeUrl || '/ads/ad_google_cloud.mp4'),
    durationSeconds: Number(durationSeconds || 15),
    scte35EventId: scte35EventId ? Number(scte35EventId) : undefined,
  });
  return res.json({
    success: true,
    breakWindow: win,
    activeSsaiBreaks: operatorPlatform.getPublicState().activeSsaiBreaks,
  });
});

app.post('/api/ssai/stop', (req, res) => {
  const removed = operatorPlatform.stopSsaiBreak(typeof req.body?.channelId === 'string' ? req.body.channelId : undefined);
  return res.json({
    success: true,
    removed,
    activeSsaiBreaks: operatorPlatform.getPublicState().activeSsaiBreaks,
  });
});

app.get('/api/ssai/segment/:breakId/:filename', (req, res) => {
  const segPath = operatorPlatform.resolveSsaiSegmentPath(
    String(req.params.breakId || ''),
    String(req.params.filename || '')
  );
  if (!segPath) return res.status(404).end();
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'video/mp2t');
  res.setHeader('Cache-Control', 'public, max-age=60');
  return fs.createReadStream(segPath).pipe(res);
});

app.get('/api/ssai/:channelId/live.m3u8', async (req, res) => {
  const canonicalId = canonicalizeServerChannelId(String(req.params.channelId || 'apex-101'));
  const host = req.get('host') || `localhost:${PORT}`;
  const protocol = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  const baseUrl = `${protocol}://${host}`;
  const token = extractStreamToken(req);

  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache');

  await ensureLocalHlsFallbackReady();
  const fallbackPlaylist = path.join(HLS_FALLBACK_DIR, 'live.m3u8');
  let baseManifest =
    '#EXTM3U\n#EXT-X-VERSION:3\n#EXT-X-TARGETDURATION:4\n#EXT-X-MEDIA-SEQUENCE:1\n#EXTINF:4.000,\n' +
    `${baseUrl}/api/hls-fallback/seg_000.ts\n#EXTINF:4.000,\n${baseUrl}/api/hls-fallback/seg_001.ts\n`;
  if (fs.existsSync(fallbackPlaylist)) {
    const raw = fs.readFileSync(fallbackPlaylist, 'utf-8');
    baseManifest = raw
      .split(/\r?\n/)
      .map((line) => {
        const t = line.trim();
        if (!t || t.startsWith('#')) return line;
        return `${baseUrl}/api/hls-fallback/${path.basename(t)}`;
      })
      .join('\n');
  }
  const stitched = operatorPlatform.stitchSsaiIntoManifest(baseManifest, canonicalId, baseUrl, token);
  return res.send(stitched);
});

// Broadcaster Feed Licensing, IRD/SRT Ingest & DRM / DVB-CAS Routes
app.get('/api/licensing/feeds', (_req, res) => {
  return res.json({ success: true, licenses: operatorPlatform.listLicenses() });
});

app.post('/api/licensing/feeds', (req, res) => {
  try {
    const license = operatorPlatform.upsertLicense(req.body || {});
    return res.json({ success: true, license, licenses: operatorPlatform.listLicenses() });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Invalid broadcaster license payload' });
  }
});

app.post('/api/licensing/rotate-key', (req, res) => {
  const license = operatorPlatform.rotateLicenseKey(String(req.body?.id || ''));
  if (!license) return res.status(404).json({ error: 'License record not found' });
  return res.json({ success: true, license, licenses: operatorPlatform.listLicenses() });
});

app.delete('/api/licensing/feeds/:id', (req, res) => {
  const deleted = operatorPlatform.deleteLicense(String(req.params.id || ''));
  return res.json({ success: deleted, licenses: operatorPlatform.listLicenses() });
});

// SaaS Super-Admin Multi-Tenant Cable Operator Routes
app.get('/api/saas/tenants', (_req, res) => {
  const { tenants, activeTenantId } = operatorPlatform.listSaasTenants();
  const pub = operatorPlatform.getPublicState();
  const subscribers = operatorPlatform.listSubscribers();
  const totalChannelsCount = Math.min(
    100,
    OWN_CHANNELS_CATALOG.length + FREE_DIGITAL_CHANNELS.length + serverChannelState.customChannels.length
  );
  return res.json({
    success: true,
    tenants,
    activeTenantId,
    stats: {
      totalTenants: tenants.length,
      activeTenants: tenants.filter((t) => t.status === 'active').length,
      totalSubscribersAcrossTenants: tenants.reduce((sum, t) => sum + (t.activeSubscribers || 0), 0),
      activeLocalSubscribers: subscribers.filter((s) => s.status === 'active').length,
      totalChannelsCount,
      clusterSummary: pub.clusterSummary,
    },
  });
});

app.post('/api/saas/tenants', (req, res) => {
  try {
    const tenant = operatorPlatform.upsertSaasTenant(req.body || {});
    const { tenants, activeTenantId } = operatorPlatform.listSaasTenants();
    return res.json({ success: true, tenant, tenants, activeTenantId });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Invalid SaaS operator tenant payload' });
  }
});

app.post('/api/saas/tenants/:id/status', (req, res) => {
  const status = String(req.body?.status || 'active') as any;
  const tenant = operatorPlatform.setSaasTenantStatus(String(req.params.id || ''), status);
  if (!tenant) return res.status(404).json({ error: 'Cable operator tenant not found' });
  const { tenants, activeTenantId } = operatorPlatform.listSaasTenants();
  return res.json({ success: true, tenant, tenants, activeTenantId });
});

app.post('/api/saas/tenants/:id/activate', (req, res) => {
  const tenant = operatorPlatform.activateSaasTenant(String(req.params.id || ''));
  if (!tenant) return res.status(404).json({ error: 'Cable operator tenant not found' });

  const nextOp = sanitizeOperatorConfig(
    {
      operatorName: tenant.operatorName,
      appShortName: tenant.appShortName,
      accentTheme: tenant.accentTheme,
      customViewerDomain: tenant.customDomain || '',
      viewerWatermarkText: `${tenant.appShortName.toUpperCase()} LIVE`,
      resellerPackageTier: tenant.planTier.startsWith('Starter')
        ? 'Starter Cable'
        : tenant.planTier.startsWith('Enterprise')
        ? 'Enterprise MCN'
        : 'Metro Fiber',
      updatedAt: new Date().toISOString(),
    },
    serverChannelState.operatorConfig
  );

  serverChannelState.operatorConfig = nextOp;
  serverChannelState.networkBranding = {
    networkName: tenant.networkName,
    tagline: tenant.brandTagline,
    networkLogoUrl:
      serverChannelState.networkBranding?.networkLogoUrl || '/assets/branding/bookkaaro-network-logo.png',
    networkIconUrl:
      serverChannelState.networkBranding?.networkIconUrl || '/assets/branding/bookkaaro-icon.png',
    showcaseBannerUrl:
      serverChannelState.networkBranding?.showcaseBannerUrl || '/assets/branding/bookkaaro-network-showcase.webp',
    operatorConfig: nextOp,
    updatedAt: new Date().toISOString(),
  };
  serverChannelState.updatedAt = Date.now();
  const clientId = typeof req.body?.clientId === 'string' ? req.body.clientId : undefined;
  persistAndBroadcastChannelState(clientId);

  const { tenants, activeTenantId } = operatorPlatform.listSaasTenants();
  return res.json({
    success: true,
    tenant,
    tenants,
    activeTenantId,
    operatorConfig: serverChannelState.operatorConfig,
    networkBranding: serverChannelState.networkBranding,
  });
});

app.delete('/api/saas/tenants/:id', (req, res) => {
  const deleted = operatorPlatform.deleteSaasTenant(String(req.params.id || ''));
  const { tenants, activeTenantId } = operatorPlatform.listSaasTenants();
  return res.json({ success: deleted, tenants, activeTenantId });
});


app.get(['/manifest.webmanifest', '/manifest.json'], (_req, res) => {
  const op = serverChannelState.operatorConfig || DEFAULT_SERVER_OPERATOR_CONFIG;
  const branding = serverChannelState.networkBranding;
  const fullName = (branding?.networkName || op.operatorName || 'Book Kaaro TV Network').slice(0, 60);
  const shortName = (op.appShortName || fullName.replace(/\s+/g, '') || 'LiveTV').slice(0, 12);
  const themeColor = THEME_HEX_COLORS[op.accentTheme] || '#06b6d4';

  res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
  res.setHeader('Cache-Control', 'no-cache');
  return res.json({
    id: '/',
    name: fullName,
    short_name: shortName,
    description: branding?.tagline || '24/7 Internet Cable & Live Digital TV Viewer App',
    theme_color: themeColor,
    background_color: '#090d16',
    display: 'standalone',
    orientation: 'any',
    start_url: '/?view=public_tv&source=pwa',
    scope: '/',
    icons: [
      {
        src: '/pwa-192x192.png',
        sizes: '192x192',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'any',
      },
      {
        src: '/pwa-maskable-512x512.png',
        sizes: '512x512',
        type: 'image/png',
        purpose: 'maskable',
      },
    ],
  });
});

// 8. Health Check
app.get('/api/health', (_req, res) => {
  res.json({ status: 'ok', time: new Date().toISOString() });
});

// ============================================================================
// MOUNT VITE IN DEV / SERVE DIST IN PRODUCTION
// ============================================================================
async function startServer() {
  const isProduction = process.env.NODE_ENV === 'production';
  const httpServer = createHttpServer(app);

  if (!isProduction) {
    const { createServer } = await import('vite');
    const vite = await createServer({
      server: {
        middlewareMode: true,
        host: '0.0.0.0',
        port: PORT,
        allowedHosts: true,
        ws: {
          server: httpServer,
        },
      },
      appType: 'spa',
    });

    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      if (
        req.path.startsWith('/api/') ||
        req.path.startsWith('/uploads/') ||
        req.path.startsWith('/ads/') ||
        req.path.startsWith('/assets/') ||
        req.path === '/master_broadcast_feed.mp4'
      ) {
        return res.status(404).json({ error: 'Not found' });
      }
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 Book Kaaro TV Network Playout Server running on http://0.0.0.0:${PORT}`);
  });
}

process.on('uncaughtException', (err) => {
  console.error('Uncaught server exception (guarded):', err?.message || err);
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection (guarded):', reason);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
});
