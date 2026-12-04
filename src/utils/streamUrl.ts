/**
 * Shared stream URL classification & proxy/HLS resolution helpers.
 * Ensures direct `.m3u8` streams, extensionless live IPTV endpoints, `http://` mixed-content
 * feeds, and `/api/proxy/hls?...` URLs work seamlessly across players and switchers.
 */

const DIRECT_VIDEO_FILE_RE = /\.(mp4|mkv|webm|mov|m4v|avi|ogv)(\?|#|$)/i;
const IMAGE_FILE_RE = /\.(png|jpe?g|webp|gif|svg|avif|bmp|ico)(\?|#|$)/i;

export function isDirectVideoFileUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/api/proxy/hls')) {
    const raw = unwrapHlsProxyUrl(trimmed);
    if (raw !== trimmed) {
      return DIRECT_VIDEO_FILE_RE.test(raw.split('#')[0]);
    }
  }
  const cleanNoHash = trimmed.split('#')[0];
  return DIRECT_VIDEO_FILE_RE.test(cleanNoHash);
}

export function isYouTubeOrDriveUrl(url?: string | null): boolean {
  if (!url) return false;
  const lower = url.trim().toLowerCase();
  return (
    lower.includes('youtube.com/') ||
    lower.includes('youtu.be/') ||
    lower.includes('youtube-nocookie.com/') ||
    lower.includes('drive.google.com/')
  );
}

export function isHlsStreamUrl(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  const lower = trimmed.toLowerCase();
  if (lower.startsWith('/api/proxy/hls') || lower.includes('/api/proxy/hls?')) {
    // Explicit media-file passthrough mode (e.g., http:// MP4/MKV) uses HTML5 <video>, not Hls.js
    if (lower.includes('mode=media')) {
      return false;
    }
    return true;
  }
  if (
    lower.includes('/api/channels/') && lower.includes('/live.m3u8') ||
    lower.includes('/api/hls-fallback/') ||
    lower.includes('/api/stream/youtube/loopback/')
  ) {
    return true;
  }
  if (lower.includes('.m3u8') || /\.m3u(\?|#|$)/i.test(lower)) {
    return true;
  }
  return false;
}

export function buildMediaProxyUrl(rawUpstreamUrl: string): string {
  const clean = (rawUpstreamUrl || '').trim();
  if (!clean) return '';
  if (clean.startsWith('/api/proxy/hls')) {
    if (clean.includes('mode=media')) return clean;
    return `${clean}&mode=media`;
  }
  if (clean.startsWith('/')) return clean;
  return `/api/proxy/hls?mode=media&url=${encodeURIComponent(clean)}`;
}

export function buildHlsProxyUrl(rawUpstreamUrl: string): string {
  const clean = (rawUpstreamUrl || '').trim();
  if (!clean) return '';
  if (clean.startsWith('/api/proxy/hls')) return clean;
  if (clean.startsWith('/') || clean.startsWith('blob:') || clean.startsWith('data:')) return clean;
  if (isYouTubeOrDriveUrl(clean)) return clean;
  if (isDirectVideoFileUrl(clean)) {
    return /^http:\/\//i.test(clean) ? buildMediaProxyUrl(clean) : clean;
  }
  return `/api/proxy/hls?url=${encodeURIComponent(clean)}`;
}

export function unwrapHlsProxyUrl(maybeProxiedUrl: string): string {
  const trimmed = (maybeProxiedUrl || '').trim();
  if (!trimmed.startsWith('/api/proxy/hls')) return trimmed;
  try {
    const u = new URL(trimmed, 'http://localhost');
    const raw = u.searchParams.get('url');
    return raw ? raw : trimmed;
  } catch {
    return trimmed;
  }
}

export function shouldProxyStreamUrl(url: string, requiresProxy?: boolean): boolean {
  const trimmed = (url || '').trim();
  if (!trimmed || !/^https?:\/\//i.test(trimmed)) return false;
  if (isYouTubeOrDriveUrl(trimmed)) return false;
  if (IMAGE_FILE_RE.test(trimmed.split('#')[0])) return false;

  // Always proxy plain http:// URLs to prevent HTTPS Mixed-Content blocking in browsers
  if (/^http:\/\//i.test(trimmed)) return true;

  // Direct HTTPS progressive video files (.mp4/.mkv/.webm) play natively without proxy unless forced
  if (isDirectVideoFileUrl(trimmed)) return false;

  // Explicit direct-CDN override for CORS-enabled HTTPS streams (e.g. CloudFront/Amagi FAST feeds)
  if (requiresProxy === false) return false;

  // Proxy HLS manifests, .m3u feeds, explicitly flagged channels, and extensionless IPTV/live endpoints
  if (requiresProxy || isHlsStreamUrl(trimmed)) return true;

  const cleanPath = trimmed.split('?')[0].split('#')[0];
  const lastSegment = cleanPath.split('/').pop() || '';
  const hasExplicitFileExt = /\.[a-z0-9]{2,5}$/i.test(lastSegment);
  return !hasExplicitFileExt;
}

export function resolvePlayableHlsUrl(url: string, requiresProxy?: boolean): string {
  if (!url) return '/master_broadcast_feed.mp4';
  const trimmed = url.trim();
  if (!trimmed) return '/master_broadcast_feed.mp4';
  if (isYouTubeOrDriveUrl(trimmed)) return trimmed;
  if (isDirectVideoFileUrl(trimmed)) {
    return /^http:\/\//i.test(trimmed) ? buildMediaProxyUrl(trimmed) : trimmed;
  }
  if (shouldProxyStreamUrl(trimmed, requiresProxy)) {
    return buildHlsProxyUrl(trimmed);
  }
  return trimmed;
}
