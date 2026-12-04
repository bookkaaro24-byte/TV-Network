/**
 * Universal YouTube Stream Ingest & Playout Helper
 * Extracts video IDs from all standard, short, live, embed, and parameter-rich YouTube URLs.
 */

export function extractYouTubeVideoId(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;

  // 1. Raw 11-char video ID (e.g. "aqz-KE-bpKQ" or "Jz_THh1B6Us")
  if (/^[a-zA-Z0-9_-]{11}$/.test(trimmed)) {
    return trimmed;
  }

  // 2. youtu.be/<id>
  const shortMatch = trimmed.match(/youtu\.be\/([a-zA-Z0-9_-]{11})/);
  if (shortMatch) return shortMatch[1];

  // 3. youtube.com/(embed|v|shorts|live)/<id>
  const pathMatch = trimmed.match(/youtube(?:-nocookie)?\.com\/(?:embed|v|shorts|live)\/([a-zA-Z0-9_-]{11})/);
  if (pathMatch) return pathMatch[1];

  // 4. youtube.com/watch? ... v=<id>
  if (trimmed.includes('youtube.com') || trimmed.includes('youtube-nocookie.com')) {
    try {
      const parsed = new URL(trimmed.startsWith('http') ? trimmed : `https://${trimmed}`);
      const v = parsed.searchParams.get('v');
      if (v && /^[a-zA-Z0-9_-]{11}$/.test(v)) return v;
    } catch {
      const vMatch = trimmed.match(/[?&]v=([a-zA-Z0-9_-]{11})/);
      if (vMatch) return vMatch[1];
    }
  }

  return null;
}

export function getYouTubeEmbedUrl(
  videoId: string,
  options?: { autoplay?: boolean; muted?: boolean; loop?: boolean }
): string {
  const auto = options?.autoplay !== false ? 1 : 0;
  const mute = options?.muted !== false ? 1 : 0;
  const loop = options?.loop ? `&loop=1&playlist=${videoId}` : '';
  const originParam =
    typeof window !== 'undefined'
      ? `&origin=${encodeURIComponent(window.location.origin)}&widget_referrer=${encodeURIComponent(window.location.origin)}`
      : '';
  return `https://www.youtube.com/embed/${videoId}?autoplay=${auto}&mute=${mute}&enablejsapi=1&playsinline=1&rel=0${loop}${originParam}`;
}

export function getYouTubeThumbnailUrl(videoId: string): string {
  return `https://img.youtube.com/vi/${videoId}/hqdefault.jpg`;
}

export interface YouTubePlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  stopVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  setVolume: (volume: number) => void;
  getVolume: () => number;
  getPlayerState: () => number;
  getCurrentTime: () => number;
  getDuration: () => number;
  getVideoUrl: () => string;
  destroy: () => void;
  loadVideoById: (videoId: string, startSeconds?: number) => void;
  cueVideoById: (videoId: string, startSeconds?: number) => void;
}

let ytApiPromise: Promise<void> | null = null;

export function loadYouTubeIframeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if ((window as any).YT && (window as any).YT.Player) {
    return Promise.resolve();
  }
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    // If window.YT already available
    if ((window as any).YT && (window as any).YT.Player) {
      resolve();
      return;
    }

    const prevHandler = (window as any).onYouTubeIframeAPIReady;
    (window as any).onYouTubeIframeAPIReady = () => {
      if (typeof prevHandler === 'function') {
        try { prevHandler(); } catch {}
      }
      resolve();
    };

    const existingScript = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existingScript) {
      const tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      tag.async = true;
      document.head.appendChild(tag);
    }

    // Safety timeout in case event already fired
    setTimeout(() => {
      if ((window as any).YT && (window as any).YT.Player) {
        resolve();
      }
    }, 1500);
  });

  return ytApiPromise;
}

export const DEFAULT_FALLBACK_YOUTUBE_VIDEO_ID = '4xDzrJKXOOY';

export const VERIFIED_EMBEDDABLE_FALLBACK_IDS = [
  '4xDzrJKXOOY',
  'LuKwFajn37U',
  'gCNeDWCI0vo',
  'aqz-KE-bpKQ',
  'RyUoz0-hRLk',
];

export const VERIFIED_YOUTUBE_FEEDS = [
  {
    id: 'yt-lofi-synth',
    videoId: '4xDzrJKXOOY',
    title: '24/7 Synthwave & Tech Focus Live Stream',
    category: 'Business',
    contentType: 'business' as const,
    description: 'Continuous verified embeddable 24/7 studio radio & focus stream.',
    durationMinutes: 180,
  },
  {
    id: 'yt-dw-news',
    videoId: 'LuKwFajn37U',
    title: 'DW News Global Livestream (YouTube Live)',
    category: 'News',
    contentType: 'business' as const,
    description: '24/7 international news, business briefings, and live world reporting.',
    durationMinutes: 180,
  },
  {
    id: 'yt-aljazeera-en',
    videoId: 'gCNeDWCI0vo',
    title: 'Al Jazeera English 24/7 Live News Stream',
    category: 'News',
    contentType: 'podcast' as const,
    description: 'Live global breaking news coverage and documentary programming.',
    durationMinutes: 180,
  },
  {
    id: 'yt-studio-live',
    videoId: 'RyUoz0-hRLk',
    title: 'Book Kaaro TV Network Studio Feed (YouTube)',
    category: 'Entertainment',
    contentType: 'podcast' as const,
    description: 'Live broadcast channel feed connected to YouTube Studio.',
    durationMinutes: 180,
  },
  {
    id: 'yt-bbb-4k',
    videoId: 'aqz-KE-bpKQ',
    title: '4K 60fps Master Cinema Showcase (Blender Open Movie)',
    category: 'Movies',
    contentType: 'podcast' as const,
    description: 'Official 4K 60fps open cinema broadcast test & movie showcase.',
    durationMinutes: 60,
  },
];
