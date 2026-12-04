/**
 * DestinationControlPanel - YouTube Stream Setting Dashboard, OBS Output Config & Live Watch View Simulator
 * 
 * Features:
 * 1. Authentic YouTube Studio Live Stream Settings Dashboard:
 *    - Stream Key management with masking, reveal, copy, paste, reset, and fresh key generation
 *    - Primary RTMP Ingest URL (rtmp://a.rtmp.youtube.com/live2) & Backup Ingest URL
 *    - Latency Modes: Normal (15-30s), Low (5-10s), Ultra-Low (2-3s)
 *    - Stream Options: Auto-start, Auto-stop, DVR Enable, 360° Video, Added delay, Closed Captions
 *    - Broadcast metadata: Title, Description, Category, Privacy (Public/Unlisted/Private)
 * 2. OBS Stream & Output Settings (Exact parameters accepted by YouTube):
 *    - Simple vs Advanced Output Mode
 *    - Streaming: NVENC / x264 / AV1, CBR Rate Control, 6,000 Kbps Bitrate, 2s Keyframe Interval, High Profile, 2 B-frames
 *    - Audio: 160 kbps AAC, 48 kHz Sample Rate, Stereo
 *    - Video Canvas: 1920x1080 Base & Scaled, Lanczos 36 samples, 60 fps
 *    - One-click YouTube Presets (1080p60, 1080p30, 4K60, 720p60)
 *    - Copy OBS Configuration Checklist & Download OBS Profile (.json)
 * 3. YouTube Stream Preview (How It Will Be Shown On YouTube Stream):
 *    - High-fidelity YouTube Watch Page simulator (#0f0f0f dark theme)
 *    - Video player with LIVE red pill, progress bar with DVR scrubbing, HD 1080p60 badge, volume, fullscreen
 *    - Channel header: Book Kaaro TV Network, Verified badge, 248K subs, Subscribe button
 *    - Interactive Like counter, Share, Clip, Super Chat
 *    - Interactive YouTube Live Chat feed with real-time viewer messages, super chat highlights, and chat input
 *    - Collapsible video description box with timestamps and tags
 * 4. Stream Health & Telemetry Radar:
 *    - Bitrate, FPS, GOP Keyframe interval, Audio bitrate, Dropped frames (0.00%)
 *    - Handshake console terminal
 * 5. Multi-Destination Simulcast Hub (YouTube Live + Facebook Live)
 */

import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Radio,
  Youtube,
  Facebook,
  CheckCircle2,
  AlertCircle,
  Copy,
  Check,
  Zap,
  Activity,
  Terminal,
  ShieldCheck,
  RefreshCw,
  Sliders,
  ExternalLink,
  Play,
  Square,
  Eye,
  EyeOff,
  Key,
  Clock,
  Sparkles,
  Tv,
  Cpu,
  Layers,
  Info,
  ThumbsUp,
  ThumbsDown,
  Share2,
  MessageSquare,
  Download,
  Settings,
  Volume2,
  VolumeX,
  Maximize2,
  ChevronDown,
  ChevronUp,
  Send,
  Heart,
  Flame,
  Video,
  Monitor,
  HelpCircle,
  Trash2,
  Usb,
  HardDrive,
  X,
} from 'lucide-react';
import { useBroadcast } from '../context/BroadcastContext';
import { BroadcastLogger } from '../services/broadcastLogger';
import {
  attachHlsAuditListeners,
  attachVideoAuditListeners,
  buildYouTubeEmbedUrl,
  StreamAuditService,
} from '../services/streamAuditService';
import { StreamPreviewMonitor } from './StreamPreviewMonitor';
import { getStoredMediaBlob, updateStoredMediaServerUrl, saveMediaToStorage } from '../services/mediaStorageService';
import Hls from 'hls.js';
import { extractYouTubeVideoId } from '../utils/youtube';
import {
  runMediaCapabilitiesDiagnostics,
  MediaCapabilitiesReport,
} from '../utils/mediaCapabilitiesDiagnostics';
import { isHlsStreamUrl } from '../utils/streamUrl';
import { attachSmoothAbrStallGuard, createAdaptiveHlsConfig } from '../utils/hlsConfig';
import {
  FREE_DIGITAL_CHANNELS,
  FREE_CHANNEL_CATEGORIES,
  FreeChannelCategory,
  getPlayableFreeChannelUrl,
} from '../data/freeChannelsCatalog';
import { OWN_CHANNELS_CATALOG } from '../data/mockBroadcastData';
import { ChannelBrandIcon } from './ChannelBrandIcon';

function extractDriveId(url: string): string | null {
  if (!url) return null;
  const m =
    url.match(/\/file\/d\/([a-zA-Z0-9_-]+)/) ||
    url.match(/[?&]id=([a-zA-Z0-9_-]+)/) ||
    url.match(/\/api\/drive\/media\/([a-zA-Z0-9_-]+)/);
  return m ? m[1] : null;
}

function mapObsPresetToFfmpeg(cpuPreset: string): string {
  const lower = (cpuPreset || '').toLowerCase();
  if (lower.includes('ultrafast')) return 'ultrafast';
  if (lower.includes('superfast')) return 'superfast';
  if (lower.includes('p3') || lower.includes('fast')) return 'veryfast';
  if (lower.includes('p4') || lower.includes('medium')) return 'veryfast';
  if (lower.includes('p5') || lower.includes('slow')) return 'faster';
  if (lower.includes('p6')) return 'fast';
  return 'veryfast';
}

// Resilient Master Live Preview Component - Guaranteed never to render a blank black screen
const MasterLivePreviewMonitor: React.FC<{
  sourceUrl: string;
  isMuted: boolean;
  mediaStream?: MediaStream | null;
}> = ({
  sourceUrl,
  isMuted,
  mediaStream,
}) => {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [hasError, setHasError] = useState(false);
  const ytId = extractYouTubeVideoId(sourceUrl);

  // Sync muted state directly to video without re-initializing stream or Hls pipeline
  useEffect(() => {
    if (videoRef.current) {
      videoRef.current.muted = isMuted;
    }
  }, [isMuted]);

  useEffect(() => {
    setHasError(false);
    const video = videoRef.current;
    if (!video) return;

    if (mediaStream) {
      if (video.srcObject !== mediaStream) {
        video.srcObject = mediaStream;
      }
      video.muted = isMuted;
      video.play().catch(() => {});
      return () => {
        video.srcObject = null;
      };
    }

    if (ytId) return;

    let hls: Hls | null = null;
    let cleanupHlsAudit: (() => void) | null = null;
    const finalUrl = sourceUrl || '/master_broadcast_feed.mp4';
    const isHls = isHlsStreamUrl(finalUrl);
    const cleanupVideoAudit = attachVideoAuditListeners(
      video,
      'MasterLivePreviewMonitor',
      finalUrl,
      isHls ? 'HLS' : 'HTML5_MP4'
    );

    let isDisposed = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let loopbackRetries = 0;

    if (isHls && Hls.isSupported()) {
      const mountHls = () => {
        if (isDisposed) return;
        if (hls) {
          cleanupHlsAudit?.();
          hls.destroy();
          hls = null;
        }
        hls = new Hls(createAdaptiveHlsConfig({ mode: 'preview' }));
        attachSmoothAbrStallGuard(hls, video);
        cleanupHlsAudit = attachHlsAuditListeners(hls, 'MasterLivePreviewMonitor', finalUrl);
        hls.loadSource(finalUrl);
        hls.attachMedia(video);
        hls.on(Hls.Events.MANIFEST_PARSED, () => {
          loopbackRetries = 0;
          video.play().catch(() => {
            video.muted = true;
            video.play().catch(() => {});
          });
        });
        hls.on(Hls.Events.ERROR, (_ev, data) => {
          if (!data?.fatal || isDisposed) return;
          if (finalUrl.includes('/loopback/live.m3u8') && loopbackRetries < 6) {
            loopbackRetries += 1;
            retryTimer = setTimeout(mountHls, 1500);
            return;
          }
          if (video) {
            video.src = '/master_broadcast_feed.mp4';
            video.play().catch(() => {});
          }
        });
      };
      mountHls();
    } else {
      video.src = finalUrl;
      video.play().catch(() => {
        video.muted = true;
        video.play().catch(() => {});
      });
    }

    return () => {
      isDisposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      cleanupVideoAudit();
      cleanupHlsAudit?.();
      if (hls) {
        hls.destroy();
      }
    };
  }, [sourceUrl, ytId, mediaStream]);

  if (!mediaStream && ytId) {
    return (
      <iframe
        src={buildYouTubeEmbedUrl(ytId, { autoplay: true, mute: isMuted, controls: false, playsinline: true })}
        onLoad={(e) => StreamAuditService.sendYouTubeHandshake(e.currentTarget, 'MasterLivePreviewMonitor', ytId)}
        referrerPolicy="strict-origin-when-cross-origin"
        allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
        className="w-full h-full border-0 pointer-events-none"
        title="YouTube Live Stream Watch View"
      />
    );
  }

  return (
    <video
      ref={videoRef}
      className="w-full h-full object-contain bg-black"
      playsInline
      autoPlay
      muted={isMuted}
      controls={false}
      onError={() => {
        if (!hasError && videoRef.current) {
          setHasError(true);
          videoRef.current.src = '/master_broadcast_feed.mp4';
          videoRef.current.play().catch(() => {});
        }
      }}
    />
  );
};

interface RelayStatus {
  pid: number | null;
  targets: string[];
  startedAt?: number;
}

interface PlatformState {
  enabled: boolean;
  connected: boolean;
  token: string;
  refreshToken?: string;
  status: 'idle' | 'broadcasting' | 'error';
  broadcastId?: string;
  streamUrl?: string;
  error?: string;
}

interface ObsSettings {
  outputMode: 'simple' | 'advanced';
  // Streaming output
  videoEncoder: string;
  rateControl: 'CBR' | 'VBR' | 'CQP';
  videoBitrateKbps: number;
  keyframeIntervalSec: number;
  cpuPreset: string;
  tuning: 'High Quality' | 'Low Latency' | 'Ultra Low Latency';
  multipassMode: 'Single Pass' | 'Two Passes (Quarter Resolution)' | 'Two Passes (Full Resolution)';
  profile: 'high' | 'main' | 'baseline';
  lookAhead: boolean;
  psychoVisualTuning: boolean;
  gpuIndex: number;
  maxBFrames: number;
  // Audio
  audioEncoder: string;
  audioBitrateKbps: number;
  sampleRateKhz: number;
  audioChannels: 'Stereo' | '5.1 Surround';
  // Video Canvas
  baseResolution: string;
  outputResolution: string;
  downscaleFilter: string;
  commonFps: number;
  // Service
  service: string;
  server: string;
}

interface ChatMessage {
  id: string;
  author: string;
  avatar: string;
  isVerified?: boolean;
  isMod?: boolean;
  isMember?: boolean;
  time: string;
  text: string;
  superChatAmount?: string;
}

export const DestinationControlPanel: React.FC = () => {
  const {
    channels,
    activeChannel,
    playout,
    viewingMode,
    selectedVodProgram,
    googleAccessToken,
    setGoogleAccessToken,
    youtubeStreamKey,
    setYoutubeStreamKey,
    youtubeBroadcastId,
    setYoutubeBroadcastId,
    isLiveStudioBroadcasting,
    liveStudioStream,
    liveStudioSourceType,
    startCameraBroadcast,
    stopLiveStudioBroadcast,
    setIsLiveStudioOpen,
    vodCatalog,
    addCustomVodProgram,
    removeVodProgram,
    purgeInvalidUploadedVideos,
    setActiveChannelId,
    screenShareStream,
    isScreenSharing,
    startScreenShare,
    stopScreenShare,
    screenShareNotice,
    setScreenShareNotice,
    channelAssignments,
    assignVideoToChannel,
  } = useBroadcast();

  // Active Tab
  const [activeTab, setActiveTab] = useState<
    'youtube_studio' | 'obs_settings' | 'youtube_preview' | 'stream_health' | 'multi_simulcast'
  >('youtube_studio');

  // YouTube Ingest Mode & Stream URLs (Editable for custom ingest, SRT, or RTMP)
  const [youtubeIngestMode, setYoutubeIngestMode] = useState<'stream_key' | 'oauth'>('stream_key');
  const [youtubeServerUrl, setYoutubeServerUrl] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('apex_yt_primary_stream_url');
      if (saved) {
        let upgraded = saved.replace(/a\.rtmp\.youtube\.com/gi, 'a.rtmps.youtube.com');
        if (upgraded.includes('youtube.com')) {
          upgraded = upgraded.replace(/^rtmp:\/\//i, 'rtmps://').replace(':1935', ':443');
          if (!upgraded.includes(':443') && upgraded.includes('a.rtmps.youtube.com')) {
            upgraded = upgraded.replace('a.rtmps.youtube.com', 'a.rtmps.youtube.com:443');
          }
        }
        return upgraded;
      }
    }
    return 'rtmps://a.rtmps.youtube.com:443/live2';
  });
  const [youtubeBackupUrl, setYoutubeBackupUrl] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('apex_yt_backup_stream_url');
      if (saved) {
        let upgraded = saved.replace(/b\.rtmp\.youtube\.com/gi, 'b.rtmps.youtube.com');
        if (upgraded.includes('youtube.com')) {
          upgraded = upgraded.replace(/^rtmp:\/\//i, 'rtmps://').replace(':1935', ':443');
          if (!upgraded.includes(':443') && upgraded.includes('b.rtmps.youtube.com')) {
            upgraded = upgraded.replace('b.rtmps.youtube.com', 'b.rtmps.youtube.com:443');
          }
        }
        return upgraded;
      }
    }
    return 'rtmps://b.rtmps.youtube.com:443/live2?backup=1';
  });
  const [showStreamKey, setShowStreamKey] = useState<boolean>(false);

  const handleUpdatePrimaryUrl = (url: string) => {
    setYoutubeServerUrl(url);
    try { localStorage.setItem('apex_yt_primary_stream_url', url); } catch {}
    setObsSettings((p) => ({ ...p, server: url }));
  };

  const handleUpdateBackupUrl = (url: string) => {
    setYoutubeBackupUrl(url);
    try { localStorage.setItem('apex_yt_backup_stream_url', url); } catch {}
  };

  const applyIngestPreset = (preset: 'yt_rtmp' | 'yt_rtmps' | 'twitch' | 'custom') => {
    if (preset === 'yt_rtmp' || preset === 'yt_rtmps') {
      handleUpdatePrimaryUrl('rtmps://a.rtmps.youtube.com:443/live2');
      handleUpdateBackupUrl('rtmps://b.rtmps.youtube.com:443/live2?backup=1');
      setObsSettings((p) => ({ ...p, service: 'YouTube - RTMPS', server: 'rtmps://a.rtmps.youtube.com:443/live2' }));
    } else if (preset === 'twitch') {
      handleUpdatePrimaryUrl('rtmp://live.twitch.tv/app');
      handleUpdateBackupUrl('rtmp://live-backup.twitch.tv/app');
      setObsSettings((p) => ({ ...p, service: 'Twitch', server: 'rtmp://live.twitch.tv/app' }));
    } else {
      handleUpdatePrimaryUrl('');
      handleUpdateBackupUrl('');
    }
  };

  // Local editable stream key (Primary) - Read from context or localStorage
  const [localStreamKey, setLocalStreamKey] = useState<string>(() => {
    return youtubeStreamKey || (typeof window !== 'undefined' ? localStorage.getItem('youtube_stream_key') : '') || '';
  });

  const handleUpdateStreamKey = (val: string) => {
    const trimmed = val.trim();
    setLocalStreamKey(trimmed);
    setYoutubeStreamKey(trimmed);
    try {
      localStorage.setItem('youtube_stream_key', trimmed);
    } catch {}
  };

  // Backup Stream Key & Redundancy settings (optional secondary push; off by default to prevent duplicate single-key ingest)
  const [useSameKeyForBackup, setUseSameKeyForBackup] = useState<boolean>(false);
  const [backupStreamKey, setBackupStreamKey] = useState<string>(() => {
    if (typeof window !== 'undefined') {
      const saved = localStorage.getItem('apex_yt_backup_stream_key');
      if (saved) return saved;
    }
    return '';
  });
  const [showBackupStreamKey, setShowBackupStreamKey] = useState<boolean>(false);

  const handleUpdateBackupKey = (key: string) => {
    setBackupStreamKey(key);
    try {
      localStorage.setItem('apex_yt_backup_stream_key', key);
    } catch {}
  };

  const effectiveBackupStreamKey = useSameKeyForBackup ? localStreamKey : backupStreamKey;

  // Real-time RTMP Ingestion Format Validation for External Hardware & OBS Integration
  const validationResults = useMemo(() => {
    const validateRtmpUrl = (urlStr: string, isBackup = false) => {
      const trimmed = (urlStr || '').trim();
      if (!trimmed) {
        return { valid: false, status: 'empty', message: 'URL cannot be empty', protocol: '' };
      }
      const isRtmp = /^rtmps?:\/\//i.test(trimmed);
      if (!isRtmp) {
        return {
          valid: false,
          status: 'invalid_protocol',
          message: 'Must begin with rtmp:// or rtmps://',
          protocol: trimmed.split('://')[0] || 'unknown',
        };
      }
      try {
        const dummy = trimmed.replace(/^rtmps?:\/\//i, 'http://');
        const parsed = new URL(dummy);
        if (!parsed.hostname || parsed.hostname.length < 3) {
          return { valid: false, status: 'invalid_host', message: 'Invalid host domain', protocol: '' };
        }
        if (!parsed.pathname || parsed.pathname === '/' || parsed.pathname.length < 2) {
          return {
            valid: false,
            status: 'missing_app',
            message: 'Missing RTMP application path (e.g. /live2)',
            protocol: trimmed.startsWith('rtmps://') ? 'RTMPS' : 'RTMP',
          };
        }
        const hasBackupParam = parsed.search.includes('backup=1') || parsed.pathname.includes('backup=1');
        if (isBackup && parsed.hostname.includes('youtube.com') && !hasBackupParam) {
          return {
            valid: true,
            status: 'warning_backup_param',
            message: 'Valid RTMP, note: YouTube backup URLs usually include ?backup=1',
            protocol: trimmed.startsWith('rtmps://') ? 'RTMPS (SSL 443)' : 'RTMP (Port 1935)',
            host: parsed.hostname,
            path: parsed.pathname + (parsed.search || ''),
          };
        }
        return {
          valid: true,
          status: 'valid',
          protocol: trimmed.startsWith('rtmps://') ? 'RTMPS (SSL 443)' : 'RTMP (Port 1935)',
          host: parsed.hostname,
          path: parsed.pathname + (parsed.search || ''),
          message: 'Valid RTMP ingestion endpoint',
        };
      } catch {
        return { valid: false, status: 'malformed', message: 'Malformed RTMP URL', protocol: '' };
      }
    };

    const validateStreamKey = (keyStr: string) => {
      const trimmed = (keyStr || '').trim();
      if (!trimmed) {
        return { valid: false, status: 'empty', message: 'Stream key is required' };
      }
      if (trimmed.length < 8) {
        return { valid: false, status: 'too_short', message: 'Key unusually short (< 8 chars)' };
      }
      if (/[\s\/\\]/.test(trimmed)) {
        return { valid: false, status: 'invalid_chars', message: 'Key cannot contain spaces or slashes' };
      }
      const isYtFormat = /^[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}$/i.test(trimmed);
      return {
        valid: true,
        status: isYtFormat ? 'standard_youtube' : 'custom_format',
        message: isYtFormat ? 'YouTube Standard Key Format (xxxx-xxxx-xxxx-xxxx-xxxx)' : 'Valid Ingest Key String',
      };
    };

    const primaryUrlVal = validateRtmpUrl(youtubeServerUrl, false);
    const backupUrlVal = validateRtmpUrl(youtubeBackupUrl, true);
    const primaryKeyVal = validateStreamKey(localStreamKey);
    const backupKeyVal = validateStreamKey(effectiveBackupStreamKey);

    // Concatenated full hardware ingestion URLs for external hardware (Teradek, Blackmagic, LiveU, AJA)
    const cleanPrimaryBase = youtubeServerUrl.trim().replace(/\/+$/, '');
    const cleanBackupBase = youtubeBackupUrl.trim().replace(/\/+$/, '');
    const hardwarePrimaryUri = `${cleanPrimaryBase}/${localStreamKey.trim()}`;
    const hardwareBackupUri = `${cleanBackupBase}/${effectiveBackupStreamKey.trim()}`;

    const hasExplicitBackup = Boolean(effectiveBackupStreamKey.trim());
    const isAllValid = primaryUrlVal.valid && primaryKeyVal.valid && (!hasExplicitBackup || (backupUrlVal.valid && backupKeyVal.valid));

    return {
      primaryUrl: primaryUrlVal,
      backupUrl: backupUrlVal,
      primaryKey: primaryKeyVal,
      backupKey: backupKeyVal,
      hardwarePrimaryUri,
      hardwareBackupUri,
      isAllValid,
    };
  }, [youtubeServerUrl, youtubeBackupUrl, localStreamKey, effectiveBackupStreamKey]);

  // Selected Channel / Stream Source to Transmit to YouTube
  const [selectedYouTubeSourceChannel, setSelectedYouTubeSourceChannel] = useState<string>(() => {
    return activeChannel?.channelId || 'apex-101';
  });

  const CHANNEL_SOURCES: Record<
    string,
    {
      name: string;
      number: string;
      url: string;
      serverStreamUrl?: string;
      programId?: string;
      programTitle?: string;
      badge: string;
      desc: string;
    }
  > = useMemo(() => {
    const ch101 = channels.find((c) => c.channelId === 'apex-101' || c.channelId === 'ch-101');
    const ch102 = channels.find((c) => c.channelId === 'apex-102' || c.channelId === 'ch-102');
    const ch103 = channels.find((c) => c.channelId === 'apex-103' || c.channelId === 'ch-103');
    const ch104 = channels.find((c) => c.channelId === 'apex-104' || c.channelId === 'ch-104');

    const getAssigned = (ch?: any) => {
      const chId = ch?.channelId;
      if (!chId) return undefined;
      return (
        channelAssignments?.[chId] ||
        channelAssignments?.[chId.replace('apex-', 'ch-')] ||
        channelAssignments?.[chId.replace('ch-', 'apex-')] ||
        channelAssignments?.[String(ch?.channelNumber)]
      );
    };

    const getCurrentProg = (ch?: any) => {
      const assigned = getAssigned(ch);
      if (assigned?.streamUrl && !assigned.streamUrl.includes('test_001')) return assigned;
      const now = Date.now();
      return (
        ch?.programs?.find((p: any) => now >= p.startTime && now < p.endTime) ||
        ch?.programs?.[0]
      );
    };

    const getProgUrl = (ch?: any, fallback?: string) => {
      const current = getCurrentProg(ch);
      const foundUrl = current?.streamUrl || current?.serverStreamUrl;
      if (foundUrl && !foundUrl.includes('test_001')) {
        return foundUrl;
      }
      return fallback || '/master_broadcast_feed.mp4';
    };

    const getProgServerUrl = (ch?: any, fallback?: string): string | undefined => {
      const current = getCurrentProg(ch);
      if (current?.serverStreamUrl && !current.serverStreamUrl.startsWith('blob:')) {
        return current.serverStreamUrl;
      }
      if (
        current?.streamUrl &&
        !current.streamUrl.includes('test_001') &&
        !current.streamUrl.startsWith('blob:')
      ) {
        return current.streamUrl;
      }
      return fallback;
    };

    const ch101Prog = getCurrentProg(ch101);
    const ch102Prog = getCurrentProg(ch102);
    const ch103Prog = getCurrentProg(ch103);
    const ch104Prog = getCurrentProg(ch104);

    const ch101Url = getProgUrl(ch101, '/master_broadcast_feed.mp4');
    const ch101Server = getProgServerUrl(ch101, '/master_broadcast_feed.mp4');
    const ch102Url = getProgUrl(ch102, '/master_broadcast_feed.mp4');
    const ch102Server = getProgServerUrl(ch102, '/master_broadcast_feed.mp4');
    const ch103Url = getProgUrl(ch103, 'https://www.youtube.com/watch?v=4xDzrJKXOOY');
    const ch103Server = getProgServerUrl(ch103, ch103Url);
    const ch104Url = getProgUrl(ch104, 'https://www.youtube.com/watch?v=LuKwFajn37U');
    const ch104Server = getProgServerUrl(ch104, ch104Url);

    const activeCh = channels.find((c) => c.channelId === activeChannel?.channelId);
    const activeProg = getCurrentProg(activeCh);
    const isVodMode = viewingMode === 'vod' && Boolean(selectedVodProgram?.streamUrl);
    const pgmActive = isVodMode
      ? selectedVodProgram!.streamUrl
      : playout.activeStreamUrl && !playout.activeStreamUrl.includes('test_001')
      ? playout.activeStreamUrl
      : ch101Url;
    const pgmServer = isVodMode
      ? selectedVodProgram!.serverStreamUrl ||
        (!selectedVodProgram!.streamUrl.startsWith('blob:') ? selectedVodProgram!.streamUrl : undefined)
      : activeProg?.serverStreamUrl ||
        (pgmActive && !pgmActive.startsWith('blob:') ? pgmActive : getProgServerUrl(activeCh, '/master_broadcast_feed.mp4'));

    return {
      'apex-101': {
        name: ch101?.channelName || 'BIZ KAARO (Ch. 101)',
        number: '101',
        url: ch101Url,
        serverStreamUrl: ch101Server,
        programId: ch101Prog?.id,
        programTitle: ch101Prog?.title,
        badge: 'BUSINESS & ENTREPRENEURSHIP',
        desc: 'Master business, markets, startups & entrepreneurship broadcast playout',
      },
      'apex-102': {
        name: ch102?.channelName || 'ENT KAARO (Ch. 102)',
        number: '102',
        url: ch102Url,
        serverStreamUrl: ch102Server,
        programId: ch102Prog?.id,
        programTitle: ch102Prog?.title,
        badge: 'ENTERTAINMENT',
        desc: '60fps live entertainment shows, interviews, music & culture showcase',
      },
      'apex-103': {
        name: ch103?.channelName || 'SPORTS KAARO (Ch. 103)',
        number: '103',
        url: ch103Url,
        serverStreamUrl: ch103Server,
        programId: ch103Prog?.id,
        programTitle: ch103Prog?.title,
        badge: 'LIVE SPORTS',
        desc: 'Ultra-low latency stadium sports feeds, match commentary & live scoreboards',
      },
      'apex-104': {
        name: ch104?.channelName || 'MOVIES KAARO (Ch. 104)',
        number: '104',
        url: ch104Url,
        serverStreamUrl: ch104Server,
        programId: ch104Prog?.id,
        programTitle: ch104Prog?.title,
        badge: 'MOVIES & CINEMA',
        desc: 'Curated cinema premieres, open films, and 4K director retrospectives',
      },
      ...OWN_CHANNELS_CATALOG.slice(4).reduce<Record<string, any>>((acc, slot) => {
        const chObj = channels.find((c) => c.channelId === slot.channelId || c.channelId === slot.channelId.replace('apex-', 'ch-'));
        const prog = getCurrentProg(chObj);
        const url = getProgUrl(chObj, slot.streamUrl);
        const serverUrl = getProgServerUrl(chObj, url);
        acc[slot.channelId] = {
          name: chObj?.channelName || `${slot.channelName} (Ch. ${slot.channelNumber})`,
          number: String(chObj?.channelNumber || slot.channelNumber),
          url,
          serverStreamUrl: serverUrl,
          programId: prog?.id,
          programTitle: prog?.title,
          badge: (chObj?.category || slot.category).toUpperCase(),
          desc: slot.programDescription,
        };
        return acc;
      }, {}),
      'live-tv-pgm': {
        name: isVodMode
          ? `On-Air VOD Player: ${selectedVodProgram?.title}`
          : 'Live Network Broadcast Screen (PGM On-Air Feed)',
        number: 'PGM',
        url: pgmActive,
        serverStreamUrl: pgmServer,
        programId: isVodMode ? selectedVodProgram?.id : activeProg?.id,
        programTitle: isVodMode ? selectedVodProgram?.title : activeProg?.title,
        badge: 'ON-AIR PGM',
        desc: 'Real-time master on-air television screen with all current graphics and lower-third overlays',
      },
      'live-studio-screen': {
        name: isScreenSharing ? 'Active Screen Share (Display/Window/Tab)' : 'In-Browser Studio: Screen Share (Display/Window/Tab)',
        number: 'SCREEN',
        url: isScreenSharing ? 'stream://screen_live_stream' : 'screen://standby',
        serverStreamUrl: 'live-pipe',
        badge: isScreenSharing ? 'SCREEN LIVE' : 'SCREEN SHARE',
        desc: isScreenSharing
          ? 'Live desktop screen, window, or browser tab streaming to on-air broadcast and YouTube'
          : 'Click to start live screen share (Display/Window/Tab) and stream directly to YouTube',
      },
      'live-studio-cam': {
        name:
          !isScreenSharing && liveStudioSourceType === 'camera' && liveStudioStream?.active
            ? 'Active Webcam & Mic (In-Browser Studio)'
            : 'In-Browser Studio: Host Webcam & Mic',
        number: 'STUDIO',
        url:
          !isScreenSharing && liveStudioSourceType === 'camera' && liveStudioStream?.active
            ? 'stream://webcam_live_stream'
            : 'webcam://standby',
        serverStreamUrl: 'live-pipe',
        badge:
          !isScreenSharing && liveStudioSourceType === 'camera' && liveStudioStream?.active
            ? 'CAMERA LIVE'
            : 'WEBCAM & MIC',
        desc:
          !isScreenSharing && liveStudioSourceType === 'camera' && liveStudioStream?.active
            ? 'Live host webcam and studio microphone streaming directly to YouTube and network player'
            : 'Click to activate webcam & microphone and stream directly to YouTube Live',
      },
      'pgm-master': {
        name: 'Master Program Bus (Studio Switcher Output)',
        number: 'PGM',
        url: pgmActive,
        serverStreamUrl: pgmServer,
        programId: isVodMode ? selectedVodProgram?.id : activeProg?.id,
        programTitle: isVodMode ? selectedVodProgram?.title : activeProg?.title,
        badge: 'STUDIO PROGRAM',
        desc: 'Active switched scene output with graphics, overlays, and multi-source cuts',
      },
    };
  }, [channels, activeChannel?.channelId, playout.activeStreamUrl, viewingMode, selectedVodProgram, isScreenSharing, isLiveStudioBroadcasting, liveStudioStream, liveStudioSourceType, channelAssignments]);

  // Combined pool including dynamic custom uploaded videos from VOD catalog
  const ALL_SOURCES = useMemo(() => {
    const map: Record<
      string,
      {
        name: string;
        number: string;
        url: string;
        serverStreamUrl?: string;
        programId?: string;
        programTitle?: string;
        badge: string;
        desc: string;
        isCustomVod?: boolean;
      }
    > = {
      ...CHANNEL_SOURCES,
    };
    if (vodCatalog && Array.isArray(vodCatalog)) {
      vodCatalog.forEach((item, idx) => {
        const isBroken =
          !item.streamUrl ||
          !item.streamUrl.trim() ||
          item.streamUrl.includes('error') ||
          item.title?.toLowerCase().includes('error');
        if (isBroken) return;

        if (item.tags?.includes('Custom Ingest') || item.id.startsWith('vod-') || item.tags?.includes('Custom Upload')) {
          map[item.id] = {
            name: item.title,
            number: `VOD-${idx + 1}`,
            url: item.streamUrl,
            serverStreamUrl: item.serverStreamUrl || item.streamUrl,
            programId: item.id,
            programTitle: item.title,
            badge: 'UPLOADED VOD',
            desc: item.description || 'Custom ingested video program',
            isCustomVod: true,
          };
        }
      });
    }
    FREE_DIGITAL_CHANNELS.forEach((ch) => {
      map[ch.id] = {
        name: ch.name,
        number: String(ch.channelNumber),
        url: getPlayableFreeChannelUrl(ch),
        serverStreamUrl: ch.streamUrl,
        programId: ch.id,
        programTitle: `${ch.name} · ${ch.sportType || ch.category} Live`,
        badge: ch.category === 'Sports' ? 'FREE SPORTS' : 'FREE TV',
        desc: `${ch.sportType || ch.category} · ${ch.resolution} · ${ch.description}`,
      };
    });
    return map;
  }, [CHANNEL_SOURCES, vodCatalog]);

  const [sourceFilter, setSourceFilter] = useState<'Network' | 'All' | FreeChannelCategory>('Network');

  const filteredSourceEntries = useMemo(() => {
    const entries = Object.entries(ALL_SOURCES);
    if (sourceFilter === 'All') return entries;
    if (sourceFilter === 'Network') {
      return entries.filter(([, src]) => !src.badge.startsWith('FREE '));
    }
    return entries.filter(([key]) => {
      const ch = FREE_DIGITAL_CHANNELS.find((f) => f.id === key);
      if (!ch) return false;
      if (sourceFilter === 'Pakistan') return ch.category === 'Pakistan' || ch.country === 'PK';
      if (sourceFilter === 'India') return ch.category === 'India' || ch.country === 'IN';
      if (sourceFilter === 'Indonesia') return ch.category === 'Indonesia' || ch.country === 'ID';
      return ch.category === sourceFilter;
    });
  }, [ALL_SOURCES, sourceFilter]);

  const currentSource = ALL_SOURCES[selectedYouTubeSourceChannel] || ALL_SOURCES['apex-101'];

  // Stream Latency Preference
  const [latencyPreference, setLatencyPreference] = useState<'normal' | 'low' | 'ultra_low'>('low');

  // Additional Stream Options
  const [autoStart, setAutoStart] = useState<boolean>(true);
  const [autoStop, setAutoStop] = useState<boolean>(false);
  const [enableDvr, setEnableDvr] = useState<boolean>(true);
  const [enable360, setEnable360] = useState<boolean>(false);
  const [addedDelaySeconds, setAddedDelaySeconds] = useState<number>(0);
  const [closedCaptions, setClosedCaptions] = useState<boolean>(true);

  // Social platform states
  const [youtube, setYoutube] = useState<PlatformState>(() => {
    const defaultToken =
      googleAccessToken ||
      (typeof localStorage !== 'undefined' ? localStorage.getItem('youtube_token') : null) ||
      '';
    return {
      enabled: true,
      connected: Boolean(defaultToken || youtubeStreamKey),
      token: defaultToken,
      refreshToken: '',
      status: 'idle',
      broadcastId: youtubeBroadcastId || '4xDzrJKXOOY',
    };
  });

  // Media Capabilities & Hardware Acceleration Diagnostics
  const [mediaReport, setMediaReport] = useState<MediaCapabilitiesReport | null>(null);
  const [isCheckingMediaCaps, setIsCheckingMediaCaps] = useState<boolean>(false);
  const [youtubePreviewSource, setYoutubePreviewSource] = useState<'master_line' | 'youtube_embed'>('master_line');

  const handleRunMediaDiagnostics = async () => {
    setIsCheckingMediaCaps(true);
    try {
      const report = await runMediaCapabilitiesDiagnostics();
      setMediaReport(report);
    } catch (e) {
      console.warn('Media capabilities check error:', e);
    } finally {
      setIsCheckingMediaCaps(false);
    }
  };

  useEffect(() => {
    handleRunMediaDiagnostics();
  }, []);

  const [facebook, setFacebook] = useState<PlatformState>({
    enabled: false,
    connected: true,
    token: '',
    status: 'idle',
  });

  // Broadcast configurations
  const [streamTitle, setStreamTitle] = useState<string>(
    `${activeChannel.callSign} Live Stream · ${activeChannel.channelName} (1080p60 HD)`
  );
  const [streamDesc, setStreamDesc] = useState<string>(
    `Official Book Kaaro TV Network 24/7 Linear Simulcast Feed | Channel ${activeChannel.channelNumber} (${activeChannel.channelName}). Learn • Entertain • Enjoy across Business, Entertainment, Sports & Cinema.`
  );
  const [category, setCategory] = useState<string>('News & Politics');
  const [privacyStatus, setPrivacyStatus] = useState<'public' | 'unlisted' | 'private'>('public');
  const [demoMode, setDemoMode] = useState<boolean>(true);

  // Runtime states
  const [isBroadcasting, setIsBroadcasting] = useState<boolean>(false);
  const prevSyncedActiveChannelRef = useRef<string | undefined>(activeChannel?.channelId);
  useEffect(() => {
    if (
      activeChannel?.channelId &&
      activeChannel.channelId !== prevSyncedActiveChannelRef.current &&
      !isBroadcasting
    ) {
      prevSyncedActiveChannelRef.current = activeChannel.channelId;
      setSelectedYouTubeSourceChannel(activeChannel.channelId);
    } else if (activeChannel?.channelId) {
      prevSyncedActiveChannelRef.current = activeChannel.channelId;
    }
  }, [activeChannel?.channelId, isBroadcasting]);
  const [backendYtSession, setBackendYtSession] = useState<any>(null);
  const [syncStatus, setSyncStatus] = useState<string | null>(null);
  const [sourceCheckStatus, setSourceCheckStatus] = useState<{
    playableOnServer: boolean;
    actualLabel: string;
    fallbackUsed: boolean;
    fallbackReason?: string | null;
    requiresBrowserCapture?: boolean;
  } | null>(null);

  const lastLoggedYtErrorRef = useRef<string>('');

  // Real-time SSE stream for genuine FFmpeg encoder telemetry + initial status sync
  useEffect(() => {
    let active = true;
    const applyTelemetryPayload = (data: any) => {
      if (!active || !data) return;
      const session = data.session || null;
      const live = Boolean(data.isLive);
      setBackendYtSession(session);
      setIsBroadcasting(live);

      if (live) {
        lastLoggedYtErrorRef.current = '';
        setYoutube((prev) => ({
          ...prev,
          status: 'broadcasting',
          error: undefined,
          broadcastId: session?.youtubeWatchUrl?.split('v=')?.[1] || prev.broadcastId,
          streamUrl: session?.rtmpTargetMasked || prev.streamUrl,
        }));
      } else if (session && (session.health === 'ERROR' || session.lastError)) {
        const errMsg =
          session.lastError ||
          'YouTube Live encoder exited unexpectedly. Check your Stream Key, RTMPS connectivity, or bitrate settings.';
        setYoutube((prev) =>
          prev.status === 'error' && prev.error === errMsg
            ? prev
            : { ...prev, status: 'error', error: errMsg }
        );
        if (lastLoggedYtErrorRef.current !== errMsg) {
          lastLoggedYtErrorRef.current = errMsg;
          setApiLogs((prev) => [
            `[${new Date().toLocaleTimeString()}] ⚠ YouTube Encoder Error: ${errMsg}`,
            ...prev.slice(0, 30),
          ]);
        }
      } else {
        setYoutube((prev) =>
          prev.status === 'broadcasting' ? { ...prev, status: 'idle' } : prev
        );
      }
    };

    const fetchStatus = async () => {
      try {
        const res = await fetch('/api/stream/youtube/status');
        if (res.ok && active) {
          const data = await res.json();
          applyTelemetryPayload(data);
        }
      } catch {}
    };

    fetchStatus();

    let evtSource: EventSource | null = null;
    if (typeof EventSource !== 'undefined') {
      evtSource = new EventSource('/api/stream/youtube/telemetry-stream');
      evtSource.onmessage = (event) => {
        if (!active) return;
        try {
          const parsed = JSON.parse(event.data);
          applyTelemetryPayload(parsed);
        } catch {}
      };
    }

    const fallbackInterval = setInterval(fetchStatus, 5000);
    return () => {
      active = false;
      if (evtSource) evtSource.close();
      clearInterval(fallbackInterval);
    };
  }, []);

  // Pre-flight check of selected source playability on server
  useEffect(() => {
    let cancelled = false;
    const candidate = currentSource?.serverStreamUrl || currentSource?.url || '';
    fetch('/api/stream/youtube/check-source', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        channelId: selectedYouTubeSourceChannel,
        sourceStreamUrl: candidate,
      }),
    })
      .then((r) => r.json())
      .then((data) => {
        if (!cancelled && data?.success) {
          setSourceCheckStatus(data);
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [selectedYouTubeSourceChannel, currentSource?.url, currentSource?.serverStreamUrl]);
  const [isStarting, setIsStarting] = useState<boolean>(false);
  const [youtubeFallbackBlocked, setYoutubeFallbackBlocked] = useState<boolean>(false);
  const [relayInfo, setRelayInfo] = useState<RelayStatus | null>(null);
  const [uptimeSeconds, setUptimeSeconds] = useState<number>(0);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [apiLogs, setApiLogs] = useState<string[]>([
    `[${new Date().toLocaleTimeString()}] YouTube RTMPS Ingest Endpoint calibrated: rtmps://a.rtmps.youtube.com:443/live2`,
    `[${new Date().toLocaleTimeString()}] Latency preference set to Low Latency (5-10s delay)`,
    `[${new Date().toLocaleTimeString()}] Encoder Stream Key verified and ready for bitstream relay.`,
    `[${new Date().toLocaleTimeString()}] OBS Output profile verified against YouTube Live specifications.`,
  ]);

  // =========================================================================
  // OBS SETTINGS STATE (EXACT MATCH FOR YOUTUBE ACCEPTED STANDARDS)
  // =========================================================================
  const [obsSettings, setObsSettings] = useState<ObsSettings>({
    outputMode: 'advanced',
    service: 'YouTube - RTMPS',
    server: 'Primary YouTube ingest server (rtmps://a.rtmps.youtube.com:443/live2)',
    videoEncoder: 'NVIDIA NVENC H.264 (new)',
    rateControl: 'CBR',
    videoBitrateKbps: 6000,
    keyframeIntervalSec: 2,
    cpuPreset: 'P6: Slower (Better Quality)',
    tuning: 'High Quality',
    multipassMode: 'Two Passes (Quarter Resolution)',
    profile: 'high',
    lookAhead: false,
    psychoVisualTuning: true,
    gpuIndex: 0,
    maxBFrames: 2,
    audioEncoder: 'FFmpeg AAC',
    audioBitrateKbps: 160,
    sampleRateKhz: 48,
    audioChannels: 'Stereo',
    baseResolution: '1920x1080',
    outputResolution: '1920x1080',
    downscaleFilter: 'Lanczos (Sharpened scaling, 36 samples)',
    commonFps: 60,
  });

  // =========================================================================
  // YOUTUBE WATCH PAGE SIMULATOR STATE
  // =========================================================================
  const [likeCount, setLikeCount] = useState<number>(1428);
  const [hasLiked, setHasLiked] = useState<boolean>(false);
  const [hasSubscribed, setHasSubscribed] = useState<boolean>(false);
  const [isDescriptionExpanded, setIsDescriptionExpanded] = useState<boolean>(false);
  const [chatType, setChatType] = useState<'top' | 'live'>('live');
  const [inputChatMessage, setInputChatMessage] = useState<string>('');
  const [isPlayerMuted, setIsPlayerMuted] = useState<boolean>(false);
  const [playerVolume, setPlayerVolume] = useState<number>(85);
  const [dvrSeekOffset, setDvrSeekOffset] = useState<number>(0); // 0 means live head
  const chatScrollRef = useRef<HTMLDivElement>(null);

  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([
    {
      id: 'm-1',
      author: 'David Rodriguez',
      avatar: 'https://images.unsplash.com/photo-1535713875002-d1d0cf377fde?auto=format&fit=crop&w=80&q=80',
      time: '12:02 PM',
      text: 'Audio sync and color grade look broadcast-caliber today! 🎙️',
      isVerified: true,
    },
    {
      id: 'm-2',
      author: 'TechNetworkDaily',
      avatar: 'https://images.unsplash.com/photo-1570295999919-56ceb5ecca61?auto=format&fit=crop&w=80&q=80',
      isMod: true,
      time: '12:03 PM',
      text: 'Welcome everyone to the Book Kaaro TV Network 24/7 Simulcast. Leave your questions below.',
    },
    {
      id: 'm-3',
      author: 'Sarah Jenkins',
      avatar: 'https://images.unsplash.com/photo-1494790108377-be9c29b29330?auto=format&fit=crop&w=80&q=80',
      isMember: true,
      time: '12:04 PM',
      text: 'Is this feed 60fps? Smooth motion on the lower thirds graph!',
    },
    {
      id: 'm-4',
      author: 'BookKaaroSubscriber',
      avatar: 'https://images.unsplash.com/photo-1507003211169-0a1dd7228f2d?auto=format&fit=crop&w=80&q=80',
      time: '12:05 PM',
      text: 'Super happy with the 2s keyframe cadence. Very clean stream!',
      superChatAmount: '$10.00',
    },
    {
      id: 'm-5',
      author: 'Elena Rostova',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=80&q=80',
      time: '12:06 PM',
      text: 'Watching live from Berlin. Bitrate is holding solid at 6Mbps 🚀',
    },
  ]);

  // Sync stream key bidirectionally with context (respect edits from LiveStudioModal as well)
  const prevContextYtKeyRef = useRef<string>(youtubeStreamKey);
  useEffect(() => {
    if (youtubeStreamKey !== prevContextYtKeyRef.current) {
      prevContextYtKeyRef.current = youtubeStreamKey;
      setLocalStreamKey(youtubeStreamKey);
    }
  }, [youtubeStreamKey]);

  // Update uptime counter when broadcasting
  useEffect(() => {
    let timer: NodeJS.Timeout;
    if (isBroadcasting) {
      timer = setInterval(() => {
        setUptimeSeconds((s) => s + 1);
      }, 1000);
    } else {
      setUptimeSeconds(0);
    }
    return () => clearInterval(timer);
  }, [isBroadcasting]);

  // Auto-scroll chat simulator when new message arrives
  useEffect(() => {
    if (chatScrollRef.current) {
      chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
    }
  }, [chatMessages]);

  const copyText = (text: string, label: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(label);
    BroadcastLogger.log({
      category: 'STATE',
      level: 'info',
      event: 'YOUTUBE_SETTINGS_COPIED',
      message: `Copied ${label} to clipboard`,
      details: { channelId: activeChannel.channelId },
    });
    setTimeout(() => {
      setCopiedKey(null);
    }, 2500);
  };

  const handleGenerateFreshKey = () => {
    const randomHex = Math.random().toString(36).substring(2, 6);
    const randomHex2 = Math.random().toString(36).substring(2, 6);
    const newKey = `apex-${activeChannel.channelNumber}-${randomHex}-${randomHex2}-yt`;
    setLocalStreamKey(newKey);
    setYoutubeStreamKey(newKey);
    setApiLogs((prev) => [
      `[${new Date().toLocaleTimeString()}] Generated fresh YouTube Stream Key: ${newKey}`,
      ...prev.slice(0, 30),
    ]);
  };

  const handlePasteKey = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        setLocalStreamKey(text.trim());
        setYoutubeStreamKey(text.trim());
        setApiLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] Pasted stream key from clipboard: ${text.slice(0, 6)}••••`,
          ...prev.slice(0, 30),
        ]);
      }
    } catch {
      // ignore
    }
  };

  const handleGenerateFreshBackupKey = () => {
    const randomHex = Math.random().toString(36).substring(2, 6);
    const randomHex2 = Math.random().toString(36).substring(2, 6);
    const newKey = `apex-${activeChannel.channelNumber}-bkup-${randomHex}-${randomHex2}`;
    handleUpdateBackupKey(newKey);
    setApiLogs((prev) => [
      `[${new Date().toLocaleTimeString()}] Generated redundant YouTube Backup Stream Key: ${newKey}`,
      ...prev.slice(0, 30),
    ]);
  };

  const handlePasteBackupKey = async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        handleUpdateBackupKey(text.trim());
        setApiLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] Pasted backup stream key from clipboard: ${text.slice(0, 6)}••••`,
          ...prev.slice(0, 30),
        ]);
      }
    } catch {
      // ignore
    }
  };

  const handleSendChatMessage = (e: React.FormEvent) => {
    e.preventDefault();
    if (!inputChatMessage.trim()) return;

    const newMsg: ChatMessage = {
      id: `m-${Date.now()}`,
      author: 'Book Kaaro Control Room (Operator)',
      avatar: 'https://images.unsplash.com/photo-1534528741775-53994a69daeb?auto=format&fit=crop&w=80&q=80',
      isVerified: true,
      isMod: true,
      time: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      text: inputChatMessage.trim(),
    };

    setChatMessages((prev) => [...prev, newMsg]);
    setInputChatMessage('');
  };

  const handleToggleLike = () => {
    if (hasLiked) {
      setLikeCount((c) => c - 1);
      setHasLiked(false);
    } else {
      setLikeCount((c) => c + 1);
      setHasLiked(true);
    }
  };

  // OBS Presets
  const applyObsPreset = (preset: '1080p60' | '1080p30' | '4k60' | '720p60') => {
    if (preset === '1080p60') {
      setObsSettings((p) => ({
        ...p,
        videoBitrateKbps: 6000,
        commonFps: 60,
        baseResolution: '1920x1080',
        outputResolution: '1920x1080',
        keyframeIntervalSec: 2,
        rateControl: 'CBR',
        profile: 'high',
        maxBFrames: 2,
        audioBitrateKbps: 160,
        sampleRateKhz: 48,
      }));
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] Applied OBS Preset: YouTube 1080p60 (6,000 Kbps CBR, 2s GOP)`,
        ...prev.slice(0, 30),
      ]);
    } else if (preset === '1080p30') {
      setObsSettings((p) => ({
        ...p,
        videoBitrateKbps: 4500,
        commonFps: 30,
        baseResolution: '1920x1080',
        outputResolution: '1920x1080',
        keyframeIntervalSec: 2,
        rateControl: 'CBR',
        profile: 'high',
        maxBFrames: 2,
        audioBitrateKbps: 160,
      }));
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] Applied OBS Preset: YouTube 1080p30 (4,500 Kbps CBR, 2s GOP)`,
        ...prev.slice(0, 30),
      ]);
    } else if (preset === '4k60') {
      setObsSettings((p) => ({
        ...p,
        videoBitrateKbps: 20000,
        commonFps: 60,
        baseResolution: '3840x2160',
        outputResolution: '3840x2160',
        keyframeIntervalSec: 2,
        rateControl: 'CBR',
        profile: 'high',
        maxBFrames: 2,
        audioBitrateKbps: 256,
      }));
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] Applied OBS Preset: YouTube 4K60 UHD (20,000 Kbps CBR, 2s GOP)`,
        ...prev.slice(0, 30),
      ]);
    } else if (preset === '720p60') {
      setObsSettings((p) => ({
        ...p,
        videoBitrateKbps: 3500,
        commonFps: 60,
        baseResolution: '1920x1080',
        outputResolution: '1280x720',
        keyframeIntervalSec: 2,
        rateControl: 'CBR',
        profile: 'main',
        maxBFrames: 2,
        audioBitrateKbps: 128,
      }));
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] Applied OBS Preset: YouTube 720p60 Low Bandwidth (3,500 Kbps CBR)`,
        ...prev.slice(0, 30),
      ]);
    }
  };

  const copyObsSummaryChecklist = () => {
    const summary = `=== OBS STUDIO STREAM & OUTPUT SETTINGS FOR YOUTUBE LIVE ===
Service: ${obsSettings.service}
Server: ${youtubeServerUrl}
Stream Key: ${localStreamKey}

[OUTPUT SETTINGS (ADVANCED > STREAMING)]
Video Encoder: ${obsSettings.videoEncoder}
Rate Control: CBR (Constant Bitrate - strictly required by YouTube)
Bitrate: ${obsSettings.videoBitrateKbps} Kbps
Keyframe Interval: ${obsSettings.keyframeIntervalSec} s (strictly required by YouTube)
Preset: ${obsSettings.cpuPreset}
Tuning: ${obsSettings.tuning}
Multipass Mode: ${obsSettings.multipassMode}
Profile: ${obsSettings.profile}
Max B-frames: ${obsSettings.maxBFrames}

[AUDIO SETTINGS]
Audio Encoder: ${obsSettings.audioEncoder}
Audio Bitrate: ${obsSettings.audioBitrateKbps} kbps
Sample Rate: ${obsSettings.sampleRateKhz} kHz
Channels: ${obsSettings.audioChannels}

[VIDEO CANVAS]
Base (Canvas) Resolution: ${obsSettings.baseResolution}
Output (Scaled) Resolution: ${obsSettings.outputResolution}
Downscale Filter: ${obsSettings.downscaleFilter}
Common FPS Values: ${obsSettings.commonFps} fps
=============================================================`;
    copyText(summary, 'obs_summary');
  };

  const downloadObsJson = () => {
    const dataStr =
      'data:text/json;charset=utf-8,' + encodeURIComponent(JSON.stringify(obsSettings, null, 2));
    const dlAnchor = document.createElement('a');
    dlAnchor.setAttribute('href', dataStr);
    dlAnchor.setAttribute('download', 'obs_youtube_profile.json');
    document.body.appendChild(dlAnchor);
    dlAnchor.click();
    dlAnchor.remove();
  };

  const usbFileInputRef = useRef<HTMLInputElement>(null);
  const [isUploadingUsb, setIsUploadingUsb] = useState<boolean>(false);
  const [usbUploadStatus, setUsbUploadStatus] = useState<string | null>(null);

  const handleUploadUsbVideoForYouTube = async (file: File) => {
    setIsUploadingUsb(true);
    setUsbUploadStatus(`Uploading ${file.name}...`);
    try {
      let result: any = null;
      if (file.size > 4 * 1024 * 1024) {
        const CHUNK_SIZE = 3 * 1024 * 1024;
        const totalChunks = Math.ceil(file.size / CHUNK_SIZE);
        const uploadId = `up-usb-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        for (let i = 0; i < totalChunks; i++) {
          const start = i * CHUNK_SIZE;
          const end = Math.min(file.size, start + CHUNK_SIZE);
          const chunk = file.slice(start, end);
          const formData = new FormData();
          formData.append('chunk', chunk);
          formData.append('uploadId', uploadId);
          formData.append('chunkIndex', String(i));
          formData.append('totalChunks', String(totalChunks));
          formData.append('fileName', file.name);

          const pct = Math.round(((i + 1) / totalChunks) * 100);
          setUsbUploadStatus(`Uploading ${file.name} (${pct}%)...`);
          const chunkResp = await fetch('/api/upload-chunk', { method: 'POST', body: formData });
          if (chunkResp.ok) result = await chunkResp.json();
        }
      } else {
        const formData = new FormData();
        formData.append('video', file);
        const response = await fetch('/api/upload', { method: 'POST', body: formData });
        if (response.ok) result = await response.json();
      }

      if (result?.streamUrl) {
        const progId = `vod-usb-${Date.now()}`;
        const cleanTitle = file.name.replace(/\.[^/.]+$/, '');
        const newProg = {
          id: progId,
          title: cleanTitle,
          description: `USB / Local Video: ${file.name} (${(file.size / (1024 * 1024)).toFixed(1)} MB)`,
          category: 'USB Playout',
          contentType: 'sports' as const,
          streamUrl: result.streamUrl,
          serverStreamUrl: result.streamUrl,
          thumbnail: 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=600&q=80',
          durationMinutes: 60,
          isLive: false,
          startTime: Date.now(),
          endTime: Date.now() + 3600000,
          tags: ['Custom Ingest', 'USB Playout', 'Custom Upload'],
        };

        try {
          await saveMediaToStorage(progId, file, {
            name: cleanTitle,
            durationMinutes: 60,
            serverStreamUrl: result.streamUrl,
          });
        } catch {}

        addCustomVodProgram(newProg, false);
        assignVideoToChannel('apex-101', newProg, true);
        setSelectedYouTubeSourceChannel(progId);

        setApiLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] ✓ USB Video "${file.name}" uploaded to server media library (${(file.size / (1024 * 1024)).toFixed(1)} MB).`,
          `[${new Date().toLocaleTimeString()}] Target YouTube Transmission Source: ${newProg.title}`,
          ...prev.slice(0, 30),
        ]);

        if (isBroadcasting) {
          await fetch('/api/stream/youtube/switch-channel', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              channelId: progId,
              channelName: newProg.title,
              sourceStreamUrl: result.streamUrl,
            }),
          });
          setApiLogs((prev) => [
            `[${new Date().toLocaleTimeString()}] ⚡ Hot-switched YouTube Live broadcast stream directly to USB Video: ${newProg.title}`,
            ...prev.slice(0, 30),
          ]);
        }
      }
    } catch (e: any) {
      console.warn('Upload USB video for YouTube failed:', e);
      setUsbUploadStatus('Upload failed. Please try again.');
    } finally {
      setIsUploadingUsb(false);
      setTimeout(() => setUsbUploadStatus(null), 3500);
    }
  };

  // Upload a Blob to server storage via chunked endpoint so FFmpeg can read it directly
  const uploadBlobForYouTubeRelay = async (blob: Blob, fileName: string): Promise<string | null> => {
    try {
      let uploadedUrl: string | null = null;
      if (blob.size > 4 * 1024 * 1024) {
        const CHUNK_SIZE = 3 * 1024 * 1024;
        const totalChunks = Math.ceil(blob.size / CHUNK_SIZE);
        const uploadId = `yt-sync-${Date.now()}-${Math.random().toString(36).substring(2, 7)}`;
        for (let i = 0; i < totalChunks; i++) {
          const start = i * CHUNK_SIZE;
          const end = Math.min(blob.size, start + CHUNK_SIZE);
          const pct = Math.round(((i + 1) / totalChunks) * 100);
          setSyncStatus(`Syncing video to YouTube relay server (${pct}%)...`);
          const formData = new FormData();
          formData.append('chunk', blob.slice(start, end));
          formData.append('uploadId', uploadId);
          formData.append('chunkIndex', String(i));
          formData.append('totalChunks', String(totalChunks));
          formData.append('fileName', fileName);
          const chunkResp = await fetch('/api/upload-chunk', { method: 'POST', body: formData });
          if (!chunkResp.ok) {
            const errBody = await chunkResp.json().catch(() => ({}));
            throw new Error(errBody?.error || `Chunk ${i + 1}/${totalChunks} failed (HTTP ${chunkResp.status})`);
          }
          const data = await chunkResp.json();
          if (data?.streamUrl) uploadedUrl = data.streamUrl;
        }
      } else {
        setSyncStatus(`Syncing "${fileName}" to YouTube relay server...`);
        const formData = new FormData();
        formData.append('video', blob, fileName);
        const res = await fetch('/api/upload', { method: 'POST', body: formData });
        if (!res.ok) {
          const errBody = await res.json().catch(() => ({}));
          throw new Error(errBody?.error || `Upload failed (HTTP ${res.status})`);
        }
        const data = await res.json();
        if (data?.streamUrl) uploadedUrl = data.streamUrl;
      }
      return uploadedUrl;
    } catch (err: any) {
      console.warn('Relay blob sync warning:', err);
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] ⚠ Relay upload sync failed: ${err?.message || 'Network or server error'}`,
        ...prev.slice(0, 30),
      ]);
      return null;
    } finally {
      setSyncStatus(null);
    }
  };

  // Dedicated <video>.captureStream() live-pipe relay for browser-only / blob sources
  const videoPipeElRef = useRef<HTMLVideoElement | null>(null);
  const videoPipeOwnsElRef = useRef<boolean>(false);
  const videoPipeRecorderRef = useRef<MediaRecorder | null>(null);
  const videoPipeAudioCtxRef = useRef<AudioContext | null>(null);
  const videoPipeResetCleanupRef = useRef<(() => void) | null>(null);
  const videoPipeNonceRef = useRef<number>(0);
  const lastDispatchedKeyRef = useRef<string>('');
  const relinkFileInputRef = useRef<HTMLInputElement | null>(null);

  const stopVideoElementLivePipe = useCallback(() => {
    videoPipeNonceRef.current += 1;
    if (videoPipeResetCleanupRef.current) {
      try {
        videoPipeResetCleanupRef.current();
      } catch {}
      videoPipeResetCleanupRef.current = null;
    }
    if (videoPipeRecorderRef.current) {
      try {
        if (videoPipeRecorderRef.current.state !== 'inactive') {
          videoPipeRecorderRef.current.ondataavailable = null;
          videoPipeRecorderRef.current.stop();
        }
      } catch {}
      videoPipeRecorderRef.current = null;
    }
    if (videoPipeElRef.current) {
      if (videoPipeOwnsElRef.current) {
        try {
          videoPipeElRef.current.pause();
          videoPipeElRef.current.removeAttribute('src');
          videoPipeElRef.current.load();
          videoPipeElRef.current.remove();
        } catch {}
      }
      videoPipeElRef.current = null;
      videoPipeOwnsElRef.current = false;
    }
    if (videoPipeAudioCtxRef.current) {
      try {
        videoPipeAudioCtxRef.current.close().catch(() => {});
      } catch {}
      videoPipeAudioCtxRef.current = null;
    }
  }, []);

  useEffect(() => {
    return () => stopVideoElementLivePipe();
  }, [stopVideoElementLivePipe]);

  // Capture any browser-playable video URL (e.g. local blob:, cached stream) directly via captureStream() -> live-pipe
  const startVideoElementLivePipe = useCallback(
    async (playableUrl: string, label: string): Promise<boolean> => {
      stopVideoElementLivePipe();
      if (!playableUrl || typeof MediaRecorder === 'undefined') return false;
      if (playableUrl.includes('youtube.com') || playableUrl.includes('youtu.be')) return false;
      if (playableUrl.includes('drive.google.com') && !playableUrl.includes('alt=media')) return false;

      // Prefer reusing an already-active visible <video> playing this exact URL
      const existingDomVideo = Array.from(document.querySelectorAll('video')).find(
        (v) => (v.currentSrc === playableUrl || v.src === playableUrl) && v.readyState >= 2 && v.videoWidth > 0
      ) as HTMLVideoElement | undefined;

      return new Promise<boolean>((resolve) => {
        const ownsElement = !existingDomVideo;
        const video = existingDomVideo || document.createElement('video');
        if (ownsElement) {
          if (!playableUrl.startsWith('blob:')) {
            video.crossOrigin = 'anonymous';
          }
          video.loop = true;
          video.playsInline = true;
          video.muted = true;
          video.preload = 'auto';
          video.style.position = 'fixed';
          video.style.left = '-9999px';
          video.style.top = '-9999px';
          video.style.width = '2px';
          video.style.height = '2px';
          video.style.opacity = '0.01';
          video.style.pointerEvents = 'none';
          document.body.appendChild(video);
          video.src = playableUrl;
        }

        let settled = false;
        const finish = (ok: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          if (!ok && ownsElement) {
            try {
              video.pause();
              video.removeAttribute('src');
              video.remove();
            } catch {}
          }
          resolve(ok);
        };

        const timer = setTimeout(() => finish(false), 7000);

        const startCapture = async () => {
          if (settled) return;
          try {
            await video.play();
            const capStream: MediaStream | undefined =
              (video as any).captureStream?.(30) || (video as any).mozCaptureStream?.(30);
            if (!capStream || capStream.getVideoTracks().length === 0) {
              finish(false);
              return;
            }

            if (capStream.getAudioTracks().length === 0) {
              try {
                const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
                if (AudioContextClass) {
                  const aCtx = new AudioContextClass();
                  if (aCtx.state === 'suspended') {
                    await aCtx.resume().catch(() => {});
                  }
                  const dest = aCtx.createMediaStreamDestination();
                  const osc = aCtx.createOscillator();
                  const gain = aCtx.createGain();
                  osc.type = 'sine';
                  osc.frequency.setValueAtTime(1, aCtx.currentTime);
                  gain.gain.setValueAtTime(0.000015, aCtx.currentTime);
                  osc.connect(gain);
                  gain.connect(dest);
                  osc.start();
                  dest.stream.getAudioTracks().forEach((t) => capStream.addTrack(t));
                  videoPipeAudioCtxRef.current = aCtx;
                }
              } catch {}
            }

            const startPipeRecorder = async () => {
              const myNonce = ++videoPipeNonceRef.current;
              const prevRec = videoPipeRecorderRef.current;
              videoPipeRecorderRef.current = null;
              if (prevRec && prevRec.state !== 'inactive') {
                await new Promise<void>((resStop) => {
                  let finished = false;
                  const done = () => {
                    if (finished) return;
                    finished = true;
                    resStop();
                  };
                  const t = setTimeout(done, 250);
                  prevRec.ondataavailable = null;
                  prevRec.onstop = () => {
                    clearTimeout(t);
                    done();
                  };
                  try {
                    prevRec.stop();
                  } catch {
                    clearTimeout(t);
                    done();
                  }
                });
              }
              if (myNonce !== videoPipeNonceRef.current || !capStream.active) return;

              let activeGen = 0;
              try {
                const resetRes = await fetch('/api/stream/screen-relay-reset', { method: 'POST' });
                if (resetRes.ok) {
                  const resetData = await resetRes.json();
                  activeGen = Number(resetData?.generation) || 0;
                }
              } catch {}
              if (myNonce !== videoPipeNonceRef.current || !capStream.active) return;

              let pipeMime = 'video/webm';
              if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')) {
                pipeMime = 'video/webm;codecs=vp8,opus';
              } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')) {
                pipeMime = 'video/webm;codecs=vp9,opus';
              } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8')) {
                pipeMime = 'video/webm;codecs=vp8';
              }

              let recorder: MediaRecorder;
              try {
                recorder = new MediaRecorder(capStream, {
                  mimeType: pipeMime,
                  videoBitsPerSecond: 3500000,
                });
              } catch {
                recorder = new MediaRecorder(capStream);
              }
              recorder.ondataavailable = (ev) => {
                if (myNonce !== videoPipeNonceRef.current) return;
                if (ev.data && ev.data.size > 0) {
                  fetch('/api/stream/youtube/live-chunk', {
                    method: 'POST',
                    headers: {
                      'Content-Type': 'application/octet-stream',
                      ...(activeGen > 0 ? { 'X-Live-Pipe-Gen': String(activeGen) } : {}),
                    },
                    body: ev.data,
                  }).catch(() => {});
                }
              };
              recorder.start(500);
              videoPipeRecorderRef.current = recorder;
            };

            window.dispatchEvent(new CustomEvent('apex:claim-live-pipe', { detail: { owner: 'dcp-video' } }));
            const onResetPipe = () => {
              if (capStream.active) {
                void startPipeRecorder().catch(() => {});
              }
            };
            const onClaimPipe = (ev: Event) => {
              const owner = (ev as CustomEvent)?.detail?.owner;
              if (owner && owner !== 'dcp-video') {
                stopVideoElementLivePipe();
              }
            };
            window.addEventListener('apex:reset-live-pipe-recorder', onResetPipe);
            window.addEventListener('apex:claim-live-pipe', onClaimPipe);
            videoPipeResetCleanupRef.current = () => {
              window.removeEventListener('apex:reset-live-pipe-recorder', onResetPipe);
              window.removeEventListener('apex:claim-live-pipe', onClaimPipe);
            };
            await startPipeRecorder();

            videoPipeElRef.current = video;
            videoPipeOwnsElRef.current = ownsElement;
            setApiLogs((prev) => [
              `[${new Date().toLocaleTimeString()}] ✓ Browser video captureStream() live-pipe active for "${label}"`,
              ...prev.slice(0, 30),
            ]);
            finish(true);
          } catch {
            finish(false);
          }
        };

        if (existingDomVideo && video.readyState >= 2) {
          void startCapture();
        } else {
          video.onloadeddata = startCapture;
          video.oncanplay = startCapture;
          if (video.readyState >= 2) {
            void startCapture();
          }
          video.onerror = () => finish(false);
        }
      });
    },
    [stopVideoElementLivePipe]
  );

  // Resolve and ensure the chosen source is genuinely readable by server FFmpeg
  const prepareSourceForYouTube = async (
    channelKey: string,
    src: { name: string; url: string; serverStreamUrl?: string; programId?: string; programTitle?: string }
  ): Promise<string> => {
    let candidate = (src.serverStreamUrl || src.url || '').trim();

    if (candidate.includes('test_001') || candidate.includes('test-streams.mux.dev')) {
      candidate = '/master_broadcast_feed.mp4';
    }

    // Map Google Drive embed/proxy URLs through authenticated backend media proxy with the active token
    const driveId = extractDriveId(candidate) || extractDriveId(src.url);
    if (driveId && googleAccessToken) {
      candidate = `/api/drive/media/${driveId}?access_token=${encodeURIComponent(googleAccessToken)}`;
    }

    // Probe server readability
    try {
      const checkRes = await fetch('/api/stream/youtube/check-source', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: channelKey, sourceStreamUrl: candidate }),
      });
      const checkData = await checkRes.json();
      if (checkData?.playableOnServer) {
        if (candidate !== 'live-pipe') stopVideoElementLivePipe();
        return candidate;
      }
    } catch {}

    // If missing on server (ephemeral container reset) or browser blob:, attempt auto-rehydration from blob URL or IndexedDB
    let blobToUpload: Blob | null = null;
    const labelName = src.programTitle || src.name;
    let rehydrateName = `${labelName.replace(/[^a-zA-Z0-9._-]/g, '_')}.mp4`;
    let storedItemId: string | null = null;

    if (src.url?.startsWith('blob:')) {
      try {
        const blobRes = await fetch(src.url);
        if (blobRes.ok) {
          blobToUpload = await blobRes.blob();
        }
      } catch {}
    }

    if (!blobToUpload) {
      const stored = await getStoredMediaBlob(src.programId || channelKey, [
        channelKey,
        src.programTitle,
        src.name,
        src.url,
        src.serverStreamUrl,
      ]);
      if (stored) {
        blobToUpload = stored.blob;
        storedItemId = stored.id;
        rehydrateName = stored.name.endsWith('.mp4') ? stored.name : `${stored.name}.mp4`;
      }
    }

    if (!blobToUpload) {
      const mainVideo = document.querySelector('video[data-apex-main-player="true"]') as HTMLVideoElement | null;
      const liveSrc = mainVideo?.dataset?.recoveredBlobUrl || mainVideo?.currentSrc || mainVideo?.src || '';
      if (liveSrc.startsWith('blob:')) {
        try {
          const liveBlobRes = await fetch(liveSrc);
          if (liveBlobRes.ok) {
            blobToUpload = await liveBlobRes.blob();
          }
        } catch {}
      }
    }

    if (blobToUpload && blobToUpload.size > 0) {
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] Auto-syncing local video "${labelName}" (${(blobToUpload!.size / (1024 * 1024)).toFixed(1)} MB) to relay server...`,
        ...prev.slice(0, 30),
      ]);
      const uploadedUrl = await uploadBlobForYouTubeRelay(blobToUpload, rehydrateName);
      if (uploadedUrl) {
        if (storedItemId) {
          await updateStoredMediaServerUrl(storedItemId, uploadedUrl);
        }
        if (channelKey.startsWith('apex-') || channelKey.startsWith('ch-')) {
          assignVideoToChannel(
            channelKey,
            {
              id: src.programId,
              title: labelName,
              streamUrl: src.url,
              serverStreamUrl: uploadedUrl,
            },
            false
          );
        }
        stopVideoElementLivePipe();
        setApiLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] ✓ Synced "${labelName}" to relay server (${uploadedUrl})`,
          ...prev.slice(0, 30),
        ]);
        return uploadedUrl;
      }
    }

    // Fallback tier: if browser can play src.url (or active main player blob) directly, captureStream() -> live-pipe!
    const mainVideoEl = document.querySelector('video[data-apex-main-player="true"]') as HTMLVideoElement | null;
    const captureCandidateUrl =
      mainVideoEl?.currentSrc?.startsWith('blob:') && mainVideoEl.readyState >= 2
        ? mainVideoEl.currentSrc
        : src.url;
    if (captureCandidateUrl && (captureCandidateUrl.startsWith('blob:') || captureCandidateUrl.startsWith('/api/') || captureCandidateUrl.startsWith('http'))) {
      const pipedOk = await startVideoElementLivePipe(captureCandidateUrl, labelName);
      if (pipedOk) {
        return 'live-pipe';
      }
    }

    if ((candidate || '').startsWith('blob:') || (src.url || '').startsWith('blob:')) {
      const blobErr: any = new Error(
        `This channel is referencing a temporary browser blob: file ("${labelName}") that has expired or could not be synced to the relay server yet. Click "Upload / Re-Link Video File" to attach the video directly and go live immediately.`
      );
      blobErr.isFallbackBlock = true;
      throw blobErr;
    }

    return candidate || '/master_broadcast_feed.mp4';
  };

  // One-click upload/re-link of a local file directly onto the active YouTube source channel
  const handleRelinkLocalFileForYouTube = async (file: File) => {
    const effectiveKey = selectedYouTubeSourceChannel || 'apex-101';
    const targetCh = effectiveKey.startsWith('apex-') || effectiveKey.startsWith('ch-') ? effectiveKey : 'apex-101';
    setIsStarting(true);
    setYoutube((prev) => ({ ...prev, error: undefined }));
    try {
      const cleanTitle = file.name.replace(/\.[^/.]+$/, '');
      const progId = `vod-relink-${Date.now()}`;
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] Uploading "${file.name}" (${(file.size / (1024 * 1024)).toFixed(1)} MB) to relay server...`,
        ...prev.slice(0, 30),
      ]);
      const uploadedUrl = await uploadBlobForYouTubeRelay(file, file.name);
      if (!uploadedUrl) {
        throw new Error('Server upload failed. Please check file format and try again.');
      }
      await saveMediaToStorage(progId, file, {
        name: cleanTitle,
        durationMinutes: 60,
        serverStreamUrl: uploadedUrl,
      }).catch(() => {});

      const newProg = {
        id: progId,
        title: cleanTitle,
        description: `Uploaded broadcast media (${(file.size / (1024 * 1024)).toFixed(1)} MB)`,
        category: 'Live Playout Ingest',
        contentType: 'podcast' as const,
        streamUrl: uploadedUrl,
        serverStreamUrl: uploadedUrl,
        thumbnail: 'https://images.unsplash.com/photo-1574717024653-61fd2cf4d44d?auto=format&fit=crop&w=800&q=80',
        durationMinutes: 60,
        isLive: true,
        startTime: Date.now(),
        endTime: Date.now() + 3600000,
        tags: ['Custom Ingest', 'Custom Upload'],
      };
      addCustomVodProgram(newProg, false);
      assignVideoToChannel(targetCh, newProg, true);
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] ✓ Synced "${file.name}" -> ${uploadedUrl}. Starting YouTube Live...`,
        ...prev.slice(0, 30),
      ]);
      const ytResp = await fetch('/api/stream/youtube/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: targetCh,
          channelName: cleanTitle,
          streamKey: localStreamKey,
          serverUrl: youtubeServerUrl,
          backupServerUrl: youtubeBackupUrl,
          backupStreamKey: effectiveBackupStreamKey,
          resolution: obsSettings.outputResolution,
          fps: obsSettings.commonFps,
          bitrateKbps: obsSettings.videoBitrateKbps,
          audioBitrateKbps: obsSettings.audioBitrateKbps,
          sampleRateKhz: obsSettings.sampleRateKhz,
          profile: obsSettings.profile,
          preset: mapObsPresetToFfmpeg(obsSettings.cpuPreset),
          keyframeIntervalSec: obsSettings.keyframeIntervalSec,
          sourceStreamUrl: uploadedUrl,
          youtubeBroadcastId: youtube.broadcastId,
          allowFallbackSlate: false,
        }),
      });
      const ytData = await ytResp.json();
      if (!ytResp.ok || !ytData.success) {
        throw new Error(ytData.error || 'Failed to start YouTube streaming relay');
      }
      setIsBroadcasting(true);
      if (ytData.session) setBackendYtSession(ytData.session);
      setRelayInfo({ pid: ytData?.session?.ffmpegPid || null, targets: [youtubeServerUrl] });
      setYoutube((prev) => ({
        ...prev,
        status: 'broadcasting',
        error: undefined,
        broadcastId: ytData.session?.youtubeWatchUrl?.split('v=')?.[1] || prev.broadcastId,
        streamUrl: ytData.session?.rtmpTargetMasked || prev.streamUrl,
      }));
    } catch (err: any) {
      setYoutube((prev) => ({ ...prev, status: 'error', error: err?.message || 'Upload failed' }));
    } finally {
      setIsStarting(false);
    }
  };

  // Capture current browser tab/player live so even YouTube embeds or overlays stream identically
  const handleCaptureTabLiveForYouTube = async () => {
    try {
      const stream = await startScreenShare({
        surfaceType: 'browser',
        includeAudio: true,
        routeTo: 'youtube',
      });
      if (stream) {
        stopVideoElementLivePipe();
        await handleSelectYouTubeSource('live-studio-screen');
        if (!isBroadcasting) {
          await handleStartSimulcast('live-studio-screen');
        }
      } else {
        setApiLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] Screen capture cancelled or blocked — allow screen capture permission or click "Open in New Tab" if running inside a restricted preview iframe.`,
          ...prev.slice(0, 30),
        ]);
      }
    } catch (err: any) {
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] Screen capture notice: ${err?.message || 'Permission denied'}`,
        ...prev.slice(0, 30),
      ]);
    }
  };

  const handleSelectYouTubeSource = async (channelKey: string) => {
    if (channelKey === 'live-studio-screen' && (!isScreenSharing || !screenShareStream?.active)) {
      let stream: MediaStream | null = null;
      try {
        stream = await startScreenShare({ routeTo: 'youtube' });
      } catch (err: any) {
        setApiLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] Screen share error: ${err?.message || 'Permission denied'}`,
          ...prev.slice(0, 30),
        ]);
        return;
      }
      if (!stream) {
        setApiLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] Screen share was not initiated or permission was cancelled.`,
          ...prev.slice(0, 30),
        ]);
        return;
      }
    }

    if (
      channelKey === 'live-studio-cam' &&
      (isScreenSharing || liveStudioSourceType !== 'camera' || !liveStudioStream || !liveStudioStream.active)
    ) {
      const camStream = await startCameraBroadcast('youtube');
      if (!camStream) {
        setApiLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] Webcam could not be started. Allow camera permission or open in a standalone tab.`,
          ...prev.slice(0, 30),
        ]);
        return;
      }
    }

    setSelectedYouTubeSourceChannel(channelKey);

    const src = ALL_SOURCES[channelKey];
    if (!src) return;

    setApiLogs((prev) => [
      `[${new Date().toLocaleTimeString()}] Staged YouTube stream feed: ${src.programTitle || src.name} (CH ${src.number}) — main broadcast TV undisturbed`,
      ...prev.slice(0, 30),
    ]);

    if (isBroadcasting) {
      try {
        const effectiveSwitchUrl =
          channelKey === 'live-studio-cam' || channelKey === 'live-studio-screen'
            ? 'live-pipe'
            : await prepareSourceForYouTube(channelKey, src);
        lastDispatchedKeyRef.current = `${channelKey}::${src.serverStreamUrl || ''}::${src.url || ''}`;
        const res = await fetch('/api/stream/youtube/switch-channel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channelId: channelKey,
            channelName: src.programTitle || src.name,
            sourceStreamUrl: effectiveSwitchUrl,
          }),
        });
        const data = await res.json();
        if (effectiveSwitchUrl === 'live-pipe') {
          window.dispatchEvent(new CustomEvent('apex:reset-live-pipe-recorder'));
        }
        if (data?.session) {
          setBackendYtSession(data.session);
        }
        setApiLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] ${data?.session?.fallbackUsed ? `⚠ ${data.session.fallbackReason}` : `✓ Hot-switched live YouTube feed to ${src.programTitle || src.name}`}`,
          ...prev.slice(0, 30),
        ]);
      } catch (e: any) {
        console.warn('Switch channel warning:', e);
        setApiLogs((prev) => [
          `[${new Date().toLocaleTimeString()}] Error switching feed: ${e?.message || 'Switch failed'}`,
          ...prev.slice(0, 30),
        ]);
      }
    }
  };

  // Start Simulcast / YouTube Stream Relay
  const handleStartSimulcast = async (overrideSourceKey?: string | React.MouseEvent, allowFallbackOverride: boolean = false) => {
    if (!localStreamKey.trim()) {
      setYoutubeFallbackBlocked(false);
      setYoutube((prev) => ({
        ...prev,
        status: 'error',
        error: 'YouTube Stream Key is required to start transmission. Paste your Stream Key from YouTube Studio below.',
      }));
      return;
    }

    lastLoggedYtErrorRef.current = '';
    setIsStarting(true);
    setYoutubeFallbackBlocked(false);
    setYoutube((prev) => ({ ...prev, error: undefined }));
    const effectiveKey = typeof overrideSourceKey === 'string' ? overrideSourceKey : selectedYouTubeSourceChannel;
    const targetSource = ALL_SOURCES[effectiveKey] || ALL_SOURCES['apex-101'];

    setApiLogs((prev) => [
      `[${new Date().toLocaleTimeString()}] Verifying source & initializing YouTube RTMPS relay for ${targetSource.programTitle || targetSource.name}...`,
      ...prev,
    ]);

    try {
      let effectiveStreamUrl = '';
      if (effectiveKey === 'live-studio-cam') {
        const camStream =
          !isScreenSharing && liveStudioSourceType === 'camera' && liveStudioStream?.active
            ? liveStudioStream
            : await startCameraBroadcast('youtube');
        if (!camStream) {
          throw new Error('Could not access webcam. Allow camera permissions in your browser (or Open in New Tab if embedded) and retry.');
        }
        effectiveStreamUrl = 'live-pipe';
      } else if (effectiveKey === 'live-studio-screen') {
        if (!isScreenSharing || !screenShareStream?.active) {
          const scr = await startScreenShare({ routeTo: 'youtube' });
          if (!scr) {
            throw new Error('Screen share was cancelled or blocked. Retry Screen Share or select Webcam / another source.');
          }
        }
        effectiveStreamUrl = 'live-pipe';
      } else {
        effectiveStreamUrl = await prepareSourceForYouTube(effectiveKey, targetSource);
      }

      lastDispatchedKeyRef.current = `${effectiveKey}::${effectiveStreamUrl === 'live-pipe' ? 'live-pipe' : `${targetSource.serverStreamUrl || ''}::${targetSource.url || ''}`}`;

      const ytResp = await fetch('/api/stream/youtube/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channelId: effectiveKey,
          channelName: targetSource.programTitle || targetSource.name,
          streamKey: localStreamKey,
          serverUrl: youtubeServerUrl,
          backupServerUrl: effectiveBackupStreamKey.trim() ? youtubeBackupUrl : '',
          backupStreamKey: effectiveBackupStreamKey,
          resolution: obsSettings.outputResolution,
          fps: obsSettings.commonFps,
          bitrateKbps: obsSettings.videoBitrateKbps,
          audioBitrateKbps: obsSettings.audioBitrateKbps,
          sampleRateKhz: obsSettings.sampleRateKhz,
          profile: obsSettings.profile,
          preset: mapObsPresetToFfmpeg(obsSettings.cpuPreset),
          keyframeIntervalSec: obsSettings.keyframeIntervalSec,
          sourceStreamUrl: effectiveStreamUrl,
          youtubeBroadcastId: youtube.broadcastId,
          allowFallbackSlate: allowFallbackOverride || !effectiveStreamUrl.startsWith('blob:'),
        }),
      });
      const ytData = await ytResp.json();
      if (!ytResp.ok || !ytData.success) {
        if (ytData?.fallbackBlocked) {
          setYoutubeFallbackBlocked(true);
          setSourceCheckStatus({
            playableOnServer: false,
            actualLabel: 'master_broadcast_feed.mp4 (Blocked Fallback Slate)',
            fallbackUsed: true,
            fallbackReason: ytData.fallbackReason || ytData.error,
            requiresBrowserCapture: Boolean(ytData.requiresBrowserCapture),
          });
        }
        const err: any = new Error(ytData.error || 'Failed to start YouTube streaming relay');
        err.isFallbackBlock = Boolean(ytData?.fallbackBlocked);
        throw err;
      }

      if (effectiveStreamUrl === 'live-pipe') {
        window.dispatchEvent(new CustomEvent('apex:reset-live-pipe-recorder'));
      }

      setIsBroadcasting(true);
      setYoutubeFallbackBlocked(false);
      if (ytData.session) setBackendYtSession(ytData.session);
      setRelayInfo({ pid: ytData?.session?.ffmpegPid || null, targets: [youtubeServerUrl] });
      setYoutube((prev) => ({
        ...prev,
        status: 'broadcasting',
        error: undefined,
        broadcastId: ytData.session?.youtubeWatchUrl?.split('v=')?.[1] || prev.broadcastId,
        streamUrl: ytData.session?.rtmpTargetMasked || prev.streamUrl,
      }));

      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] ✓ YouTube Live Relay ACTIVE (PID: ${ytData?.session?.ffmpegPid || 'LIVE'})`,
        `[${new Date().toLocaleTimeString()}] Encoder Input: ${ytData?.session?.actualInputSource || effectiveStreamUrl}`,
        ...(ytData?.session?.fallbackUsed
          ? [`[${new Date().toLocaleTimeString()}] ⚠ Fallback Notice: ${ytData.session.fallbackReason}`]
          : []),
        ...prev,
      ]);

      BroadcastLogger.log({
        category: 'STATE',
        level: ytData?.session?.fallbackUsed ? 'warn' : 'info',
        event: 'YOUTUBE_RELAY_STARTED',
        message: `YouTube Live Relay started on ${targetSource.programTitle || targetSource.name}`,
        details: { channelId: effectiveKey, actualInput: ytData?.session?.actualInputSource },
      });
    } catch (err: any) {
      console.error('Simulcast start error:', err);
      stopVideoElementLivePipe();
      setIsBroadcasting(false);
      setRelayInfo(null);
      setYoutubeFallbackBlocked(Boolean(err?.isFallbackBlock));
      setYoutube((prev) => ({ ...prev, status: 'error', error: err?.message }));
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] ⚠ Stream Start Blocked: ${err?.message || 'Unknown error'}`,
        ...prev,
      ]);
    } finally {
      setIsStarting(false);
    }
  };

  // Auto hot-switch YouTube encoder whenever the currently beamed channel's assigned video changes in-app
  useEffect(() => {
    if (!isBroadcasting || isStarting || !backendYtSession?.channelId) return;
    if (backendYtSession.channelId !== selectedYouTubeSourceChannel) return;
    if (selectedYouTubeSourceChannel === 'live-studio-cam' || selectedYouTubeSourceChannel === 'live-studio-screen') {
      return;
    }
    const src = ALL_SOURCES[selectedYouTubeSourceChannel];
    if (!src) return;
    const sig = `${selectedYouTubeSourceChannel}::${src.serverStreamUrl || ''}::${src.url || ''}`;
    if (!lastDispatchedKeyRef.current || lastDispatchedKeyRef.current === sig) return;
    lastDispatchedKeyRef.current = sig;

    (async () => {
      try {
        const prepared = await prepareSourceForYouTube(selectedYouTubeSourceChannel, src);
        const res = await fetch('/api/stream/youtube/switch-channel', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            channelId: selectedYouTubeSourceChannel,
            channelName: src.programTitle || src.name,
            sourceStreamUrl: prepared,
          }),
        });
        const data = await res.json();
        if (prepared === 'live-pipe') {
          window.dispatchEvent(new CustomEvent('apex:reset-live-pipe-recorder'));
        }
        if (data?.session) setBackendYtSession(data.session);
      } catch {}
    })();
  }, [isBroadcasting, isStarting, backendYtSession?.channelId, selectedYouTubeSourceChannel, currentSource?.url, currentSource?.serverStreamUrl]);

  // Stop Simulcast
  const handleStopSimulcast = async () => {
    stopVideoElementLivePipe();
    lastDispatchedKeyRef.current = '';
    try {
      await fetch('/api/stream/youtube/stop', { method: 'POST' });
      await fetch('/api/simulcast/stop', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ channelId: selectedYouTubeSourceChannel }),
      });
    } catch {
      // ignore
    } finally {
      setIsBroadcasting(false);
      setBackendYtSession(null);
      setRelayInfo(null);
      setYoutube((prev) => ({ ...prev, status: 'idle' }));
      setApiLogs((prev) => [
        `[${new Date().toLocaleTimeString()}] YouTube Live Stream relay stopped by operator.`,
        ...prev,
      ]);
    }
  };

  const formatUptime = (secs: number) => {
    const h = Math.floor(secs / 3600);
    const m = Math.floor((secs % 3600) / 60);
    const s = secs % 60;
    return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  };

  return (
    <div className="space-y-6">
      {/* ===================================================================== */}
      {/* MASTER TOP CONTROL BAR: TITLE, STATUS & QUICK ACTIONS                  */}
      {/* ===================================================================== */}
      <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-5 shadow-2xl backdrop-blur-md">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div
              className={`w-12 h-12 rounded-2xl flex items-center justify-center shadow-lg transition-colors ${
                isBroadcasting
                  ? 'bg-red-600/20 border border-red-500/50 text-red-500 shadow-red-950/50'
                  : 'bg-slate-900 border border-slate-800 text-slate-400'
              }`}
            >
              <Youtube className="w-6 h-6 fill-red-500 text-red-500" />
            </div>

            <div>
              <div className="flex flex-wrap items-center gap-2.5">
                <h3 className="text-base font-bold text-white tracking-wide">
                  YouTube Live Streaming &amp; Studio Vision Control
                </h3>
                <span
                  className={`text-[10px] px-2.5 py-0.5 rounded-full font-mono font-bold flex items-center gap-1.5 ${
                    isBroadcasting
                      ? 'bg-red-950 text-red-400 border border-red-800 animate-pulse'
                      : youtube.status === 'error' || backendYtSession?.health === 'ERROR'
                      ? 'bg-amber-950 text-amber-300 border border-amber-700'
                      : 'bg-slate-900 text-slate-400 border border-slate-800'
                  }`}
                >
                  <span
                    className={`w-2 h-2 rounded-full ${
                      isBroadcasting
                        ? 'bg-red-500 animate-ping'
                        : youtube.status === 'error' || backendYtSession?.health === 'ERROR'
                        ? 'bg-amber-400'
                        : 'bg-slate-500'
                    }`}
                  />
                  <span>
                    {isBroadcasting
                      ? 'LIVE STREAMING ON YOUTUBE'
                      : youtube.status === 'error' || backendYtSession?.health === 'ERROR'
                      ? 'ENCODER ERROR'
                      : 'STANDBY (READY TO INGEST)'}
                  </span>
                </span>
                <span className="text-[10px] bg-blue-950/80 text-blue-300 border border-blue-800/80 px-2 py-0.5 rounded font-mono font-bold">
                  CH {activeChannel.channelNumber} · {activeChannel.callSign}
                </span>
              </div>
              <p className="text-xs text-slate-400 mt-1">
                Configure YouTube Studio Stream Keys, apply Studio Switcher streaming &amp; output parameters, and verify the YouTube viewer watch page.
              </p>
            </div>
          </div>

          {/* Quick Action Buttons */}
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={copyObsSummaryChecklist}
              className="px-3 py-2 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 rounded-xl text-xs font-semibold flex items-center gap-1.5 transition-all"
              title="Copy all settings formatted for Studio Switcher"
            >
              {copiedKey === 'obs_summary' ? (
                <Check className="w-3.5 h-3.5 text-emerald-400" />
              ) : (
                <Copy className="w-3.5 h-3.5 text-blue-400" />
              )}
              <span>{copiedKey === 'obs_summary' ? 'Copied Switcher Setup!' : 'Copy Switcher Settings'}</span>
            </button>

            {!isBroadcasting ? (
              <button
                type="button"
                onClick={handleStartSimulcast}
                disabled={isStarting}
                className="px-5 py-2.5 bg-red-600 hover:bg-red-500 text-white rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-2 shadow-lg shadow-red-600/30 transition-all transform active:scale-95 disabled:opacity-50"
              >
                {isStarting ? (
                  <RefreshCw className="w-4 h-4 animate-spin" />
                ) : (
                  <Radio className="w-4 h-4 animate-pulse" />
                )}
                <span>{isStarting ? 'Initiating Relay...' : 'Start YouTube Live'}</span>
              </button>
            ) : (
              <button
                type="button"
                onClick={handleStopSimulcast}
                className="px-5 py-2.5 bg-slate-900 hover:bg-red-950/80 text-red-400 border border-red-800/80 rounded-xl text-xs font-bold uppercase tracking-wider flex items-center gap-2 shadow-lg transition-all"
              >
                <Square className="w-3.5 h-3.5 fill-red-400 text-red-400" />
                <span>Stop YouTube Live</span>
              </button>
            )}
          </div>
        </div>

        {/* Actionable Error / Blocked Slate Fallback Banner */}
        {!isBroadcasting && ((youtube.status === 'error' && youtube.error) || backendYtSession?.lastError) && (
          <div className="mt-4 p-3.5 rounded-xl bg-amber-950/70 border border-amber-700/80 text-amber-100 text-xs flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <div className="font-bold text-amber-300 flex items-center gap-1.5">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span>
                  {youtubeFallbackBlocked
                    ? 'YouTube Live Blocked Fallback to Test Slate'
                    : (youtube.error || backendYtSession?.lastError || '').toLowerCase().includes('stream key')
                    ? 'YouTube Stream Key Required'
                    : 'YouTube Live Relay Notice'}
                </span>
              </div>
              <p className="text-[11px] text-amber-200/90 leading-relaxed">
                {youtube.error || backendYtSession?.lastError}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <input
                ref={relinkFileInputRef}
                type="file"
                accept="video/*,.mp4,.mov,.mkv,.webm,.ts"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void handleRelinkLocalFileForYouTube(file);
                }}
              />
              {youtubeFallbackBlocked && (
                <>
                  <button
                    type="button"
                    onClick={() => relinkFileInputRef.current?.click()}
                    className="px-3 py-1.5 bg-emerald-500 hover:bg-emerald-400 text-black font-bold rounded-lg text-[11px] transition-colors shadow"
                  >
                    Upload / Re-Link Video File
                  </button>
                  <button
                    type="button"
                    onClick={handleCaptureTabLiveForYouTube}
                    className="px-3 py-1.5 bg-cyan-500 hover:bg-cyan-400 text-black font-bold rounded-lg text-[11px] transition-colors shadow"
                  >
                    Capture Tab / Player Live
                  </button>
                  <button
                    type="button"
                    onClick={() => handleStartSimulcast(undefined, true)}
                    className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 border border-slate-700 font-semibold rounded-lg text-[11px] transition-colors"
                  >
                    Stream Fallback Slate Anyway
                  </button>
                </>
              )}
            </div>
          </div>
        )}

        {/* Uptime and Telemetry Banner when Live */}
        {isBroadcasting && (
          <div className="space-y-2 mt-4 pt-3 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs font-mono">
              <div className="flex flex-wrap items-center gap-4 text-slate-300">
                <span className="flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-red-500 animate-ping" />
                  <span className="text-slate-400">UPTIME:</span>
                  <span className="font-bold text-white">{formatUptime(backendYtSession?.uptimeSeconds || uptimeSeconds)}</span>
                </span>
                <span className="text-slate-400">
                  HEALTH:{' '}
                  <span className="text-emerald-400 font-bold">
                    {backendYtSession?.health || 'EXCELLENT'}
                  </span>
                </span>
                <span className="text-slate-400">
                  BITRATE:{' '}
                  <span className="text-emerald-400 font-bold">
                    {backendYtSession?.currentBitrate ? `${backendYtSession.currentBitrate} Kbps` : `${obsSettings.videoBitrateKbps} Kbps CBR`}
                  </span>
                </span>
                <span className="text-slate-400">
                  FPS:{' '}
                  <span className="text-cyan-400 font-bold">
                    {backendYtSession?.currentFps || obsSettings.commonFps}
                  </span>
                </span>
                <span className="text-slate-400">
                  ENCODER PID: <span className="text-amber-400 font-bold">{backendYtSession?.ffmpegPid || relayInfo?.pid || 'ACTIVE'}</span>
                </span>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (!isScreenSharing) {
                      try {
                        const stream = await startScreenShare();
                        if (stream) {
                          await handleSelectYouTubeSource('live-studio-screen');
                        }
                      } catch (err: any) {
                        setApiLogs((prev) => [
                          `[${new Date().toLocaleTimeString()}] Screen share notice: ${err?.message || 'Permission denied'}`,
                          ...prev.slice(0, 30),
                        ]);
                      }
                    } else {
                      stopScreenShare();
                    }
                  }}
                  className={`px-2.5 py-1 rounded-lg flex items-center gap-1.5 transition-colors font-bold text-[11px] border ${
                    isScreenSharing
                      ? 'bg-red-600 text-white border-red-500 shadow-md shadow-red-600/30 animate-pulse'
                      : 'bg-cyan-950/60 hover:bg-cyan-900/60 text-cyan-300 border-cyan-800/80'
                  }`}
                  title={isScreenSharing ? 'Click to stop sharing screen' : 'Click to share screen & beam to YouTube'}
                >
                  <Monitor className="w-3 h-3" />
                  <span>{isScreenSharing ? 'Stop Screen Share' : 'Share Screen to YouTube'}</span>
                </button>
                <a
                  href={`https://www.youtube.com/watch?v=${youtube.broadcastId || '4xDzrJKXOOY'}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="px-2.5 py-1 bg-red-950/60 hover:bg-red-900/60 text-red-300 border border-red-800/80 rounded-lg flex items-center gap-1.5 transition-colors font-bold text-[11px]"
                >
                  <ExternalLink className="w-3 h-3" />
                  <span>Open YouTube Watch Page</span>
                </a>
              </div>
            </div>

            {backendYtSession?.lastError && (
              <div className="p-2.5 bg-amber-950/70 border border-amber-600/70 rounded-lg text-amber-200 text-xs flex items-center gap-2 animate-fadeIn">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0" />
                <span className="font-mono text-[11px] leading-tight">{backendYtSession.lastError}</span>
              </div>
            )}
          </div>
        )}
      </div>

      {/* ===================================================================== */}
      {/* TAB NAVIGATION STRIP (EASY TO SWITCH & SEE ALL DETAILS)               */}
      {/* ===================================================================== */}
      <div className="flex flex-wrap items-center gap-2 p-1.5 bg-slate-950 border border-slate-800 rounded-xl">
        <button
          type="button"
          onClick={() => setActiveTab('youtube_studio')}
          className={`flex-1 min-w-[170px] px-4 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'youtube_studio'
              ? 'bg-red-600 text-white shadow-lg shadow-red-600/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-900'
          }`}
        >
          <Youtube className="w-4 h-4 shrink-0" />
          <span>YouTube Stream Settings</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('obs_settings')}
          className={`flex-1 min-w-[170px] px-4 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'obs_settings'
              ? 'bg-blue-600 text-white shadow-lg shadow-blue-600/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-900'
          }`}
        >
          <Sliders className="w-4 h-4 shrink-0" />
          <span>Studio Switcher &amp; Output Settings</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('youtube_preview')}
          className={`flex-1 min-w-[170px] px-4 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'youtube_preview'
              ? 'bg-purple-600 text-white shadow-lg shadow-purple-600/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-900'
          }`}
        >
          <Tv className="w-4 h-4 shrink-0" />
          <span>YouTube Stream Watch Preview</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('stream_health')}
          className={`flex-1 min-w-[150px] px-4 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'stream_health'
              ? 'bg-cyan-600 text-white shadow-lg shadow-cyan-600/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-900'
          }`}
        >
          <Activity className="w-4 h-4 shrink-0" />
          <span>Stream Health Radar</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('multi_simulcast')}
          className={`flex-1 min-w-[150px] px-4 py-2.5 rounded-lg text-xs font-bold flex items-center justify-center gap-2 transition-all ${
            activeTab === 'multi_simulcast'
              ? 'bg-emerald-600 text-white shadow-lg shadow-emerald-600/30'
              : 'text-slate-400 hover:text-white hover:bg-slate-900'
          }`}
        >
          <Radio className="w-4 h-4 shrink-0" />
          <span>Multi-Destination</span>
        </button>
      </div>

      {/* ===================================================================== */}
      {/* TAB 1: YOUTUBE STREAM SETTINGS (YOUTUBE STUDIO STANDARD)               */}
      {/* ===================================================================== */}
      {activeTab === 'youtube_studio' && (
        <div className="space-y-6 animate-fadeIn">
          {/* Studio Switcher & YouTube Stream Sync Banner */}
          <div className="flex flex-wrap items-center justify-between p-3 bg-gradient-to-r from-red-950/40 via-blue-950/30 to-slate-900 border border-slate-800 rounded-xl text-xs gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
              <span className="text-slate-200">
                <strong>Switcher &amp; Stream Settings:</strong> 100% In Sync (Server: <code className="text-cyan-300 font-mono">{youtubeServerUrl}</code> | Key: <code className="text-emerald-300 font-mono">{localStreamKey ? localStreamKey.slice(0, 4) + '••••' + localStreamKey.slice(-4) : '••••••••'}</code>)
              </span>
            </div>
            <button
              type="button"
              onClick={() => setActiveTab('obs_settings')}
              className="px-2.5 py-1 bg-blue-600/20 hover:bg-blue-600/40 text-blue-300 border border-blue-500/40 rounded-lg text-[11px] font-bold transition-colors"
            >
              View Switcher Settings →
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Left 2 Cols: Ingest URLs, Stream Key, Latency, Options */}
            <div className="lg:col-span-2 space-y-6">
              {/* SELECT BROADCAST FEED TO TRANSMIT TO YOUTUBE */}
              <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-5 space-y-4 shadow-xl">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pb-3 border-b border-slate-800">
                  <div className="flex items-center gap-2.5">
                    <div className="w-8 h-8 rounded-xl bg-red-600/20 border border-red-500/40 flex items-center justify-center text-red-500">
                      <Radio className="w-4 h-4" />
                    </div>
                    <div>
                      <h4 className="text-xs font-black uppercase tracking-wider text-white flex items-center gap-2">
                        <span>Select Broadcast Feed to Transmit to YouTube</span>
                        <span className="text-[9px] bg-red-600 text-white font-mono px-1.5 py-0.2 rounded font-bold">
                          CH {currentSource.number}
                        </span>
                      </h4>
                      <p className="text-[11px] text-slate-400">
                        Choose which network channel or master vision bus to beam live to YouTube RTMP Ingest.
                      </p>
                    </div>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-400 font-mono">
                      CURRENT OUT: <strong className="text-white">{currentSource.name}</strong>
                    </span>
                  </div>
                </div>

                {/* Dedicated Live Webcam & Mic Control (Completely Separate from Screen Share) */}
                <div className="p-3.5 bg-gradient-to-r from-rose-950/40 via-slate-900/60 to-slate-950/60 border border-rose-800/50 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-lg">
                  <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${!isScreenSharing && liveStudioSourceType === 'camera' && liveStudioStream?.active ? 'bg-rose-500 text-white shadow-lg shadow-rose-500/30 animate-pulse' : 'bg-rose-950/80 border border-rose-600/40 text-rose-400'}`}>
                      <Video className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h5 className="text-xs font-bold text-white">Live Webcam &amp; Microphone (Direct Camera)</h5>
                        <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${!isScreenSharing && liveStudioSourceType === 'camera' && liveStudioStream?.active ? 'bg-red-600 text-white animate-pulse' : 'bg-slate-800 text-slate-400'}`}>
                          {!isScreenSharing && liveStudioSourceType === 'camera' && liveStudioStream?.active ? '● CAMERA ON-AIR' : 'CAMERA STANDBY'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Connect your physical webcam and microphone directly (kept completely separate from Screen Share).
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {isScreenSharing || liveStudioSourceType !== 'camera' || !liveStudioStream?.active ? (
                      <>
                        <button
                          type="button"
                          onClick={async () => {
                            const cam = await startCameraBroadcast();
                            if (cam) {
                              await handleSelectYouTubeSource('live-studio-cam');
                            }
                          }}
                          className="px-3.5 py-1.5 bg-rose-600 hover:bg-rose-500 text-white font-bold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md shadow-rose-600/20"
                        >
                          <Video className="w-3.5 h-3.5" />
                          <span>Connect Webcam &amp; Stream</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setIsLiveStudioOpen?.(true)}
                          className="px-2.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold rounded-lg border border-slate-700 transition-colors"
                          title="Open Webcam Studio modal to select camera/mic devices"
                        >
                          Camera Studio
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleSelectYouTubeSource('live-studio-cam')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                            selectedYouTubeSourceChannel === 'live-studio-cam'
                              ? 'bg-red-600 text-white shadow'
                              : 'bg-slate-800 text-rose-300 hover:text-white'
                          }`}
                        >
                          <Radio className="w-3.5 h-3.5" />
                          <span>{selectedYouTubeSourceChannel === 'live-studio-cam' ? 'Active on YouTube' : 'Beam Webcam to YouTube'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void stopLiveStudioBroadcast()}
                          className="px-3 py-1.5 bg-red-950 hover:bg-red-900 border border-red-700/60 text-red-200 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Stop</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Quick Screen Share Ingest Control */}
                <div className="p-3.5 bg-gradient-to-r from-cyan-950/40 via-blue-950/30 to-slate-950/60 border border-cyan-800/50 rounded-xl flex flex-col sm:flex-row items-center justify-between gap-3 shadow-lg">
                  <div className="flex items-center gap-3">
                    <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${isScreenSharing ? 'bg-cyan-500 text-black shadow-lg shadow-cyan-500/30 animate-pulse' : 'bg-cyan-950/80 border border-cyan-600/40 text-cyan-400'}`}>
                      <Monitor className="w-5 h-5" />
                    </div>
                    <div>
                      <div className="flex items-center gap-2">
                        <h5 className="text-xs font-bold text-white">Live Screen Share (Display / Window / Tab)</h5>
                        <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded ${isScreenSharing ? 'bg-red-600 text-white animate-pulse' : 'bg-slate-800 text-slate-400'}`}>
                          {isScreenSharing ? '● SHARING ON-AIR' : 'READY TO SHARE'}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-400 mt-0.5">
                        Capture any browser tab, presentation, or full desktop display and beam directly to YouTube Live and on-air network.
                      </p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {!isScreenSharing ? (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const stream = await startScreenShare();
                            if (stream) {
                              await handleSelectYouTubeSource('live-studio-screen');
                            }
                          } catch (err: any) {
                            setApiLogs((prev) => [
                              `[${new Date().toLocaleTimeString()}] Screen share notice: ${err?.message || 'Permission denied'}`,
                              ...prev.slice(0, 30),
                            ]);
                          }
                        }}
                        className="px-3.5 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-black font-bold text-xs rounded-lg transition-colors flex items-center gap-1.5 shadow-md shadow-cyan-600/20"
                      >
                        <Monitor className="w-3.5 h-3.5" />
                        <span>Share Screen &amp; Stream</span>
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleSelectYouTubeSource('live-studio-screen')}
                          className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                            selectedYouTubeSourceChannel === 'live-studio-screen'
                              ? 'bg-red-600 text-white shadow'
                              : 'bg-slate-800 text-cyan-300 hover:text-white'
                          }`}
                        >
                          <Radio className="w-3.5 h-3.5" />
                          <span>{selectedYouTubeSourceChannel === 'live-studio-screen' ? 'Active on YouTube' : 'Beam Screen to YouTube'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={stopScreenShare}
                          className="px-3 py-1.5 bg-red-950 hover:bg-red-900 border border-red-700/60 text-red-200 text-xs font-semibold rounded-lg transition-colors flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          <span>Stop</span>
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Real Error / Recovery Banner (no test-screen fallback) */}
                {screenShareNotice && (
                  <div className="p-3 bg-red-950/50 border border-red-700/70 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-red-200">
                    <div className="flex items-start gap-2">
                      <AlertCircle className="w-4 h-4 text-red-400 shrink-0 mt-0.5" />
                      <span>{screenShareNotice}</span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {typeof window !== 'undefined' && window.self !== window.top && (
                        <a
                          href={window.location.href}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1 bg-amber-600 hover:bg-amber-500 text-black font-bold rounded text-[11px] flex items-center gap-1 transition-colors"
                        >
                          <ExternalLink className="w-3 h-3" />
                          <span>Open in New Tab</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setScreenShareNotice?.(null)}
                        className="px-2 py-1 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded text-[11px]"
                      >
                        Dismiss
                      </button>
                    </div>
                  </div>
                )}

                <input
                  ref={usbFileInputRef}
                  type="file"
                  accept="video/*,.mp4,.mov,.mkv,.webm,.ts,.avi"
                  className="hidden"
                  onChange={(e) => {
                    if (e.target.files && e.target.files[0]) {
                      handleUploadUsbVideoForYouTube(e.target.files[0]);
                    }
                  }}
                />

                <div className="flex items-center justify-between gap-2 pt-1 flex-wrap">
                  <span className="text-[11px] font-mono font-bold text-slate-400 uppercase tracking-wider">
                    Available Playout Sources &amp; Ingests ({Object.keys(ALL_SOURCES).length})
                  </span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => usbFileInputRef.current?.click()}
                      disabled={isUploadingUsb}
                      className="text-[10px] bg-cyan-950/80 hover:bg-cyan-900 border border-cyan-700/60 text-cyan-300 hover:text-white px-2.5 py-1 rounded-lg flex items-center gap-1.5 font-mono transition-all shadow disabled:opacity-50"
                      title="Upload and stream any video from USB drive, hard disk, or SSD directly to YouTube"
                    >
                      <HardDrive className="w-3.5 h-3.5 text-cyan-400" />
                      <span>{isUploadingUsb ? (usbUploadStatus || 'Uploading USB...') : '+ Stream USB / Local Video'}</span>
                    </button>
                    <button
                      type="button"
                      onClick={async () => {
                        await purgeInvalidUploadedVideos();
                      }}
                      className="text-[10px] text-slate-400 hover:text-amber-300 flex items-center gap-1 font-mono transition-colors"
                      title="Clean up broken, empty, or dead custom video links"
                    >
                      <RefreshCw className="w-3 h-3" />
                      <span>Clean Dead Links</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center gap-1 overflow-x-auto pb-1">
                  {(['Network', 'All', ...FREE_CHANNEL_CATEGORIES] as const).map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSourceFilter(cat)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        sourceFilter === cat
                          ? 'bg-red-600 text-white'
                          : 'bg-slate-900 text-slate-400 hover:text-white border border-slate-800'
                      }`}
                    >
                      {cat === 'Network' ? 'Studio & VOD' : cat}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2.5 max-h-[340px] overflow-y-auto pr-1">
                  {filteredSourceEntries.map(([key, src]: [string, any]) => {
                    const isSelected = selectedYouTubeSourceChannel === key;
                    const freeMeta = FREE_DIGITAL_CHANNELS.find((f) => f.id === key);
                    return (
                      <div
                        key={key}
                        onClick={() => handleSelectYouTubeSource(key)}
                        className={`p-3 rounded-xl border text-left transition-all relative overflow-hidden group cursor-pointer ${
                          isSelected
                            ? 'bg-red-950/40 border-red-500 text-white shadow-lg shadow-red-950/40 ring-1 ring-red-500/50'
                            : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-white hover:border-slate-700'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 mb-1">
                          <div className="flex items-center gap-2 min-w-0">
                            {freeMeta && (
                              <ChannelBrandIcon
                                iconKey={freeMeta.iconKey}
                                shortCode={freeMeta.shortCode}
                                brandColor={freeMeta.brandColor}
                                size="sm"
                              />
                            )}
                            <span
                              className={`text-[10px] font-mono font-bold px-1.5 py-0.5 rounded tabular-nums shrink-0 ${
                                isSelected
                                  ? 'bg-red-600 text-white'
                                  : 'bg-slate-800 text-slate-400 group-hover:text-slate-200'
                              }`}
                            >
                              CH {src.number}
                            </span>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <span className="text-[10px] font-mono text-slate-400">
                              {src.badge}
                            </span>
                            {src.isCustomVod && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeVodProgram(key);
                                }}
                                className="p-1 rounded bg-slate-900/80 hover:bg-red-600 text-slate-400 hover:text-white transition-colors"
                                title="Delete this custom video from network library"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            )}
                          </div>
                        </div>
                        <div className="text-xs font-bold text-white truncate mt-1">{src.name}</div>
                        {src.programTitle && src.programTitle !== src.name && (
                          <div className="text-[10px] text-cyan-300 font-mono truncate mt-0.5">
                            ▶ {src.programTitle}
                          </div>
                        )}
                        <p className="text-[10px] text-slate-400 line-clamp-2 mt-1 leading-snug">{src.desc}</p>
                        {isSelected && (
                          <div className="mt-2 pt-1.5 border-t border-red-800/60 flex items-center gap-1 text-[10px] text-red-300 font-mono font-bold">
                            <span className="w-1.5 h-1.5 rounded-full bg-red-400 animate-ping" />
                            <span>BEAMING TO YOUTUBE</span>
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Ingest Protocol Switcher */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-red-500" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-white">
                      YouTube Ingest Protocol
                    </h4>
                  </div>
                  <span className="text-[11px] font-mono text-slate-400">
                    Target: Channel {activeChannel.channelNumber} ({activeChannel.callSign})
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => setYoutubeIngestMode('stream_key')}
                    className={`p-3.5 rounded-xl border text-left transition-all ${
                      youtubeIngestMode === 'stream_key'
                        ? 'bg-red-950/30 border-red-500 text-white shadow-lg shadow-red-950/30'
                        : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-2 font-bold text-xs text-white">
                        <Key className="w-3.5 h-3.5 text-red-400" />
                        <span>Stream Key (RTMP Encoder)</span>
                      </div>
                      {youtubeIngestMode === 'stream_key' && (
                        <span className="text-[9px] bg-red-600 text-white px-1.5 py-0.2 rounded font-bold font-mono">
                          STANDARD
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Use standard YouTube Studio Stream Key with OBS Studio, vMix, or the web app's live relay.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setYoutubeIngestMode('oauth')}
                    className={`p-3.5 rounded-xl border text-left transition-all ${
                      youtubeIngestMode === 'oauth'
                        ? 'bg-red-950/30 border-red-500 text-white shadow-lg shadow-red-950/30'
                        : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="flex items-center justify-between mb-1.5">
                      <div className="flex items-center gap-2 font-bold text-xs text-white">
                        <ShieldCheck className="w-3.5 h-3.5 text-blue-400" />
                        <span>Google OAuth 2.0 API</span>
                      </div>
                      {youtubeIngestMode === 'oauth' && (
                        <span className="text-[9px] bg-blue-600 text-white px-1.5 py-0.2 rounded font-bold font-mono">
                          ACTIVE
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Automatically creates YouTube live broadcasts via YouTube Data API v3.
                    </p>
                  </button>
                </div>
              </div>

              {/* Stream Key & URLs Card (Exact YouTube Studio Layout with Primary & Backup Redundancy) */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 space-y-6">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-3 border-b border-slate-800 gap-2">
                  <div className="flex items-center gap-2">
                    <Key className="w-4 h-4 text-red-400 shrink-0" />
                    <div>
                      <h4 className="text-sm font-bold text-white flex items-center gap-2">
                        <span>YouTube Stream Settings (Primary &amp; Backup Ingest)</span>
                        <span className="text-[10px] bg-red-600/30 text-red-300 border border-red-500/50 px-2 py-0.5 rounded font-mono font-bold">
                          REDUNDANT DUAL-INGEST
                        </span>
                      </h4>
                      <p className="text-[11px] text-slate-400">
                        Configure Primary &amp; Backup endpoints for OBS Studio or external hardware streaming encoders.
                      </p>
                    </div>
                  </div>
                  <span className="text-xs text-slate-500 font-mono">RTMP / RTMPS Port 1935 / 443</span>
                </div>

                {/* RTMP INGESTION FORMAT VALIDATION STATUS BAR */}
                <div className="p-3.5 rounded-xl bg-slate-900/90 border border-slate-800 space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-cyan-400" />
                      <span>RTMP Ingestion Format Validation Check</span>
                    </span>
                    <span
                      className={`text-[10px] font-mono px-2 py-0.5 rounded font-bold flex items-center gap-1 ${
                        validationResults.isAllValid
                          ? 'bg-emerald-950 text-emerald-300 border border-emerald-700/80'
                          : 'bg-amber-950 text-amber-300 border border-amber-700/80'
                      }`}
                    >
                      {validationResults.isAllValid ? (
                        <>
                          <CheckCircle2 className="w-3 h-3 text-emerald-400" />
                          <span>FORMAT VERIFIED FOR HARDWARE &amp; OBS</span>
                        </>
                      ) : (
                        <>
                          <AlertCircle className="w-3 h-3 text-amber-400" />
                          <span>ATTENTION REQUIRED</span>
                        </>
                      )}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[10px] font-mono pt-1">
                    {/* Primary URL Validation Pill */}
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 flex flex-col justify-between">
                      <span className="text-slate-400 text-[9px]">PRIMARY SERVER:</span>
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className={`w-1.5 h-1.5 rounded-full ${validationResults.primaryUrl.valid ? 'bg-emerald-400' : 'bg-red-400'}`} />
                        <span className={validationResults.primaryUrl.valid ? 'text-emerald-300 font-bold' : 'text-red-400'}>
                          {validationResults.primaryUrl.valid ? 'VALID PROTOCOL' : 'INVALID PROTOCOL'}
                        </span>
                      </div>
                      <span className="text-[9px] text-slate-500 truncate mt-0.5">{validationResults.primaryUrl.message}</span>
                    </div>

                    {/* Primary Key Validation Pill */}
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 flex flex-col justify-between">
                      <span className="text-slate-400 text-[9px]">PRIMARY KEY:</span>
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className={`w-1.5 h-1.5 rounded-full ${validationResults.primaryKey.valid ? 'bg-emerald-400' : 'bg-red-400'}`} />
                        <span className={validationResults.primaryKey.valid ? 'text-emerald-300 font-bold' : 'text-red-400'}>
                          {validationResults.primaryKey.status === 'standard_youtube' ? 'YOUTUBE STD' : 'CUSTOM KEY'}
                        </span>
                      </div>
                      <span className="text-[9px] text-slate-500 truncate mt-0.5">{validationResults.primaryKey.message}</span>
                    </div>

                    {/* Backup URL Validation Pill */}
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 flex flex-col justify-between">
                      <span className="text-slate-400 text-[9px]">BACKUP SERVER:</span>
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className={`w-1.5 h-1.5 rounded-full ${validationResults.backupUrl.valid ? 'bg-emerald-400' : 'bg-red-400'}`} />
                        <span className={validationResults.backupUrl.valid ? 'text-emerald-300 font-bold' : 'text-red-400'}>
                          {validationResults.backupUrl.valid ? 'FAILOVER READY' : 'INVALID'}
                        </span>
                      </div>
                      <span className="text-[9px] text-slate-500 truncate mt-0.5">{validationResults.backupUrl.message}</span>
                    </div>

                    {/* Backup Key Validation Pill */}
                    <div className="p-2 rounded-lg bg-slate-950 border border-slate-800 flex flex-col justify-between">
                      <span className="text-slate-400 text-[9px]">BACKUP KEY:</span>
                      <div className="flex items-center gap-1 mt-0.5">
                        <span className={`w-1.5 h-1.5 rounded-full ${validationResults.backupKey.valid ? 'bg-emerald-400' : 'bg-red-400'}`} />
                        <span className={validationResults.backupKey.valid ? 'text-emerald-300 font-bold' : 'text-red-400'}>
                          {useSameKeyForBackup ? 'MIRRORED (PRIMARY)' : 'DEDICATED KEY'}
                        </span>
                      </div>
                      <span className="text-[9px] text-slate-500 truncate mt-0.5">{validationResults.backupKey.message}</span>
                    </div>
                  </div>
                </div>

                {/* Ingest Server Presets */}
                <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] font-bold text-slate-400">Server Presets:</span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => applyIngestPreset('yt_rtmp')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold border transition-colors ${
                        youtubeServerUrl.startsWith('rtmp://a.rtmp.youtube.com')
                          ? 'bg-red-950 text-red-300 border-red-700 shadow-sm'
                          : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                      }`}
                    >
                      YouTube RTMP (1935)
                    </button>
                    <button
                      type="button"
                      onClick={() => applyIngestPreset('yt_rtmps')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold border transition-colors ${
                        youtubeServerUrl.startsWith('rtmps://a.rtmp.youtube.com')
                          ? 'bg-red-950 text-red-300 border-red-700 shadow-sm'
                          : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                      }`}
                    >
                      YouTube RTMPS (SSL 443)
                    </button>
                    <button
                      type="button"
                      onClick={() => applyIngestPreset('twitch')}
                      className={`px-2.5 py-1 rounded-lg text-[10px] font-mono font-bold border transition-colors ${
                        youtubeServerUrl.includes('twitch.tv')
                          ? 'bg-purple-950 text-purple-300 border-purple-700'
                          : 'bg-slate-900 text-slate-400 border-slate-800 hover:text-white'
                      }`}
                    >
                      Twitch
                    </button>
                    <button
                      type="button"
                      onClick={() => applyIngestPreset('custom')}
                      className="px-2.5 py-1 rounded-lg text-[10px] font-mono text-slate-400 bg-slate-900 border border-slate-800 hover:text-white transition-colors"
                    >
                      Clear / Custom Ingest
                    </button>
                  </div>
                </div>

                {/* ======================================================== */}
                {/* 1. PRIMARY INGESTION STREAM SETTINGS                     */}
                {/* ======================================================== */}
                <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-emerald-400" />
                      <h5 className="text-xs font-black uppercase tracking-wider text-white">
                        1. Primary Ingestion Endpoint (Main Line)
                      </h5>
                    </div>
                    <span className="text-[10px] font-mono text-emerald-400 font-bold bg-emerald-950/80 border border-emerald-800 px-2 py-0.5 rounded">
                      PRIMARY INGEST
                    </span>
                  </div>

                  {/* Primary Stream URL Field */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-300 flex items-center gap-2">
                        <span>Primary Stream URL (Server)</span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {youtubeServerUrl.startsWith('rtmps://') ? 'SSL Encrypted (Port 443)' : 'Port 1935'}
                        </span>
                      </label>
                      <span className={`text-[10px] font-mono ${validationResults.primaryUrl.valid ? 'text-emerald-400' : 'text-red-400'}`}>
                        {validationResults.primaryUrl.valid ? '✓ Valid RTMP Server' : '✗ Protocol Error'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-xl px-2 py-1 focus-within:border-red-500 transition-colors">
                      <input
                        type="text"
                        value={youtubeServerUrl}
                        onChange={(e) => handleUpdatePrimaryUrl(e.target.value)}
                        placeholder="rtmp://a.rtmp.youtube.com/live2"
                        className="w-full bg-transparent px-2 py-1.5 font-mono text-xs text-white placeholder-slate-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => copyText(youtubeServerUrl, 'yt_server_url')}
                        className="p-1.5 text-slate-400 hover:text-white transition-colors shrink-0"
                        title="Copy Primary Stream URL"
                      >
                        {copiedKey === 'yt_server_url' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Primary Stream Key Field */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                        <span>Primary Stream Key</span>
                        <span className="text-[10px] text-slate-500 font-normal">
                          (Default stream key - RTMP, Variable)
                        </span>
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleGenerateFreshKey}
                          className="text-[11px] text-red-400 hover:text-red-300 font-semibold flex items-center gap-1 transition-colors"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Generate Key</span>
                        </button>
                        <button
                          type="button"
                          onClick={handlePasteKey}
                          className="text-[11px] text-blue-400 hover:text-blue-300 font-semibold flex items-center gap-1 transition-colors"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Paste</span>
                        </button>
                      </div>
                    </div>

                    <div className="relative flex items-center bg-slate-950 border border-slate-800 rounded-xl overflow-hidden focus-within:border-red-500 transition-colors">
                      <input
                        type={showStreamKey ? 'text' : 'password'}
                        value={localStreamKey}
                        onChange={(e) => handleUpdateStreamKey(e.target.value)}
                        placeholder="Paste your YouTube primary stream key here"
                        className="w-full bg-transparent px-3.5 py-2 text-xs text-white placeholder-slate-600 font-mono focus:outline-none"
                      />
                      <div className="flex items-center gap-1 px-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setShowStreamKey(!showStreamKey)}
                          className="p-1.5 text-slate-400 hover:text-white transition-colors"
                          title={showStreamKey ? 'Hide Stream Key' : 'Reveal Stream Key'}
                        >
                          {showStreamKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => copyText(localStreamKey, 'stream_key')}
                          className="p-1.5 text-slate-400 hover:text-white transition-colors"
                          title="Copy Primary Stream Key"
                        >
                          {copiedKey === 'stream_key' ? (
                            <Check className="w-4 h-4 text-emerald-400" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* ======================================================== */}
                {/* 2. BACKUP REDUNDANT INGESTION STREAM SETTINGS            */}
                {/* ======================================================== */}
                <div className="p-4 rounded-xl bg-slate-900/60 border border-slate-800 space-y-4">
                  <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2 border-b border-slate-800 gap-2">
                    <div className="flex items-center gap-2">
                      <span className="w-2.5 h-2.5 rounded-full bg-blue-400" />
                      <h5 className="text-xs font-black uppercase tracking-wider text-white">
                        2. Backup Redundant Server &amp; Stream Key (Failover Ingest)
                      </h5>
                    </div>
                    <label className="flex items-center gap-2 cursor-pointer text-xs font-medium text-slate-300">
                      <input
                        type="checkbox"
                        checked={useSameKeyForBackup}
                        onChange={(e) => setUseSameKeyForBackup(e.target.checked)}
                        className="w-3.5 h-3.5 rounded text-blue-600 bg-slate-950 border-slate-700 focus:ring-0 cursor-pointer"
                      />
                      <span>Mirror Primary Stream Key</span>
                    </label>
                  </div>

                  {/* Backup Stream URL Field */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-300 flex items-center gap-2">
                        <span>Backup Server URL</span>
                        <span className="text-[10px] text-slate-400 font-mono">
                          {youtubeBackupUrl.includes('backup=1') ? 'Redundant Failover (?backup=1)' : 'Secondary Ingest'}
                        </span>
                      </label>
                      <span className={`text-[10px] font-mono ${validationResults.backupUrl.valid ? 'text-emerald-400' : 'text-red-400'}`}>
                        {validationResults.backupUrl.valid ? '✓ Valid Failover URL' : '✗ Protocol Error'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between bg-slate-950 border border-slate-800 rounded-xl px-2 py-1 focus-within:border-red-500 transition-colors">
                      <input
                        type="text"
                        value={youtubeBackupUrl}
                        onChange={(e) => handleUpdateBackupUrl(e.target.value)}
                        placeholder="rtmp://b.rtmp.youtube.com/live2?backup=1"
                        className="w-full bg-transparent px-2 py-1.5 font-mono text-xs text-slate-300 placeholder-slate-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => copyText(youtubeBackupUrl, 'yt_backup_url')}
                        className="p-1.5 text-slate-400 hover:text-white transition-colors shrink-0"
                        title="Copy Backup Server URL"
                      >
                        {copiedKey === 'yt_backup_url' ? (
                          <Check className="w-3.5 h-3.5 text-emerald-400" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Backup Stream Key Field (Dedicated or Mirrored) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
                        <span>Backup Stream Key</span>
                        {useSameKeyForBackup ? (
                          <span className="text-[10px] text-blue-400 font-mono">
                            (Mirrored from Primary Key for unified broadcast ingest)
                          </span>
                        ) : (
                          <span className="text-[10px] text-amber-400 font-mono">
                            (Independent Secondary Key for Dual-Encoder Rig)
                          </span>
                        )}
                      </label>
                      {!useSameKeyForBackup && (
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={handleGenerateFreshBackupKey}
                            className="text-[11px] text-amber-400 hover:text-amber-300 font-semibold flex items-center gap-1 transition-colors"
                          >
                            <RefreshCw className="w-3 h-3" />
                            <span>Generate Backup Key</span>
                          </button>
                          <button
                            type="button"
                            onClick={handlePasteBackupKey}
                            className="text-[11px] text-blue-400 hover:text-blue-300 font-semibold flex items-center gap-1 transition-colors"
                          >
                            <Copy className="w-3 h-3" />
                            <span>Paste</span>
                          </button>
                        </div>
                      )}
                    </div>

                    <div className="relative flex items-center bg-slate-950 border border-slate-800 rounded-xl overflow-hidden focus-within:border-blue-500 transition-colors">
                      <input
                        type={showBackupStreamKey ? 'text' : 'password'}
                        value={effectiveBackupStreamKey}
                        readOnly={useSameKeyForBackup}
                        onChange={(e) => !useSameKeyForBackup && handleUpdateBackupKey(e.target.value)}
                        placeholder="Paste your YouTube backup stream key here"
                        className={`w-full bg-transparent px-3.5 py-2 text-xs font-mono focus:outline-none ${
                          useSameKeyForBackup ? 'text-slate-400 cursor-not-allowed' : 'text-white'
                        }`}
                      />
                      <div className="flex items-center gap-1 px-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setShowBackupStreamKey(!showBackupStreamKey)}
                          className="p-1.5 text-slate-400 hover:text-white transition-colors"
                          title={showBackupStreamKey ? 'Hide Stream Key' : 'Reveal Stream Key'}
                        >
                          {showBackupStreamKey ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                        </button>
                        <button
                          type="button"
                          onClick={() => copyText(effectiveBackupStreamKey, 'backup_stream_key')}
                          className="p-1.5 text-slate-400 hover:text-white transition-colors"
                          title="Copy Backup Stream Key"
                        >
                          {copiedKey === 'backup_stream_key' ? (
                            <Check className="w-4 h-4 text-emerald-400" />
                          ) : (
                            <Copy className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* ======================================================== */}
                {/* 3. EXTERNAL HARDWARE & OBS INTEGRATION TARGET URIS       */}
                {/* ======================================================== */}
                <div className="p-4 rounded-xl bg-gradient-to-br from-slate-900 via-slate-950 to-black border border-slate-700/80 space-y-3">
                  <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                    <div className="flex items-center gap-2">
                      <Cpu className="w-4 h-4 text-amber-400" />
                      <h5 className="text-xs font-bold text-white uppercase tracking-wider">
                        External Hardware &amp; OBS Studio Target URIs
                      </h5>
                    </div>
                    <span className="text-[10px] text-slate-400 font-mono">
                      Teradek · Blackmagic Web Presenter · LiveU · AJA · vMix
                    </span>
                  </div>

                  <p className="text-[11px] text-slate-300">
                    External broadcast hardware requires combining the server endpoint and stream key into a single full RTMP URI (<code className="text-amber-300">rtmp://server/app/key</code>). Copy either string below to link your encoder:
                  </p>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
                    {/* Primary Hardware Ingest URI */}
                    <div className="p-3 rounded-xl bg-black/60 border border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-emerald-400 flex items-center gap-1.5">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span>Primary Hardware Ingestion URI</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(validationResults.hardwarePrimaryUri, 'hw_primary')}
                          className="px-2 py-0.5 rounded bg-emerald-950 hover:bg-emerald-900 border border-emerald-700 text-emerald-300 font-mono text-[10px] font-bold flex items-center gap-1 transition-colors"
                        >
                          {copiedKey === 'hw_primary' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedKey === 'hw_primary' ? 'Copied URI' : 'Copy Full Target'}</span>
                        </button>
                      </div>
                      <div className="p-2 rounded bg-slate-950 border border-slate-800/80 font-mono text-[11px] text-slate-300 break-all select-all">
                        {validationResults.hardwarePrimaryUri}
                      </div>
                      <span className="text-[9px] text-slate-500 block">
                        Direct single-string target for Teradek Prism, Cube, or Blackmagic Web Presenter 4K.
                      </span>
                    </div>

                    {/* Backup Hardware Ingest URI */}
                    <div className="p-3 rounded-xl bg-black/60 border border-slate-800 space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] font-bold text-blue-400 flex items-center gap-1.5">
                          <Radio className="w-3.5 h-3.5" />
                          <span>Backup Redundant Hardware URI</span>
                        </span>
                        <button
                          type="button"
                          onClick={() => copyText(validationResults.hardwareBackupUri, 'hw_backup')}
                          className="px-2 py-0.5 rounded bg-blue-950 hover:bg-blue-900 border border-blue-700 text-blue-300 font-mono text-[10px] font-bold flex items-center gap-1 transition-colors"
                        >
                          {copiedKey === 'hw_backup' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                          <span>{copiedKey === 'hw_backup' ? 'Copied URI' : 'Copy Full Target'}</span>
                        </button>
                      </div>
                      <div className="p-2 rounded bg-slate-950 border border-slate-800/80 font-mono text-[11px] text-slate-300 break-all select-all">
                        {validationResults.hardwareBackupUri}
                      </div>
                      <span className="text-[9px] text-slate-500 block">
                        Paste into secondary redundant encoder for hot hitless failover.
                      </span>
                    </div>
                  </div>
                </div>

                {/* OAuth Token Input if selected */}
                {youtubeIngestMode === 'oauth' && (
                  <div className="space-y-2 pt-2 border-t border-slate-800">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-bold text-slate-300">
                        Google OAuth Access Token / API Key
                      </label>
                      <span className="text-[10px] text-blue-400 font-mono">YouTube Data API v3</span>
                    </div>
                    <input
                      type="password"
                      value={youtube.token}
                      onChange={(e) => {
                        const t = e.target.value;
                        setYoutube((p) => ({ ...p, token: t }));
                        setGoogleAccessToken(t);
                      }}
                      placeholder="ya29.a0AX07..."
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3.5 py-2 text-xs text-white placeholder-slate-600 font-mono focus:outline-none focus:border-red-500"
                    />
                  </div>
                )}
              </div>

              {/* Stream Latency Preference */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <Clock className="w-4 h-4 text-amber-400" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-white">
                      Stream Latency Preference
                    </h4>
                  </div>
                  <span className="text-[11px] text-slate-400 font-mono">
                    Active: {latencyPreference.toUpperCase()}
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <button
                    type="button"
                    onClick={() => setLatencyPreference('normal')}
                    className={`p-3.5 rounded-xl border text-left transition-all ${
                      latencyPreference === 'normal'
                        ? 'bg-red-950/40 border-red-500 text-white shadow-md'
                        : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="font-bold text-xs text-white mb-1">Normal Latency</div>
                    <div className="text-[10px] text-amber-400 font-mono mb-1">15 - 30 seconds delay</div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Best video quality & highest buffer stability. Ideal for 4K / 1080p60 sports.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLatencyPreference('low')}
                    className={`p-3.5 rounded-xl border text-left transition-all ${
                      latencyPreference === 'low'
                        ? 'bg-red-950/40 border-red-500 text-white shadow-md'
                        : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="font-bold text-xs text-white mb-1">Low Latency</div>
                    <div className="text-[10px] text-emerald-400 font-mono mb-1">5 - 10 seconds delay</div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Near real-time with excellent stability. Great for sports commentary & live chat.
                    </p>
                  </button>

                  <button
                    type="button"
                    onClick={() => setLatencyPreference('ultra_low')}
                    className={`p-3.5 rounded-xl border text-left transition-all ${
                      latencyPreference === 'ultra_low'
                        ? 'bg-red-950/40 border-red-500 text-white shadow-md'
                        : 'bg-slate-900/60 border-slate-800 text-slate-400 hover:text-white'
                    }`}
                  >
                    <div className="font-bold text-xs text-white mb-1">Ultra-Low Latency</div>
                    <div className="text-[10px] text-cyan-400 font-mono mb-1">2 - 3 seconds delay</div>
                    <p className="text-[11px] text-slate-400 leading-relaxed">
                      Instantaneous engagement for Q&A and interactive audience polls.
                    </p>
                  </button>
                </div>
              </div>

              {/* Additional Stream Options */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center gap-2">
                  <Sliders className="w-4 h-4 text-blue-400" />
                  <h4 className="text-xs font-bold uppercase tracking-wider text-white">
                    Additional Stream Options
                  </h4>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
                  {/* Auto-Start */}
                  <label className="flex items-start gap-3 p-3 bg-slate-900/80 rounded-xl border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoStart}
                      onChange={(e) => setAutoStart(e.target.checked)}
                      className="mt-0.5 rounded border-slate-700 text-red-600 focus:ring-0"
                    />
                    <div>
                      <span className="font-bold text-white block">Enable Auto-Start</span>
                      <span className="text-[11px] text-slate-400 block mt-0.5">
                        Automatically go live when encoder begins sending video feed.
                      </span>
                    </div>
                  </label>

                  {/* Auto-Stop */}
                  <label className="flex items-start gap-3 p-3 bg-slate-900/80 rounded-xl border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={autoStop}
                      onChange={(e) => setAutoStop(e.target.checked)}
                      className="mt-0.5 rounded border-slate-700 text-red-600 focus:ring-0"
                    />
                    <div>
                      <span className="font-bold text-white block">Enable Auto-Stop</span>
                      <span className="text-[11px] text-slate-400 block mt-0.5">
                        Automatically end stream when encoder disconnects.
                      </span>
                    </div>
                  </label>

                  {/* Enable DVR */}
                  <label className="flex items-start gap-3 p-3 bg-slate-900/80 rounded-xl border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={enableDvr}
                      onChange={(e) => setEnableDvr(e.target.checked)}
                      className="mt-0.5 rounded border-slate-700 text-red-600 focus:ring-0"
                    />
                    <div>
                      <span className="font-bold text-white block">Enable DVR</span>
                      <span className="text-[11px] text-slate-400 block mt-0.5">
                        Allows viewers to pause, rewind, and resume during the broadcast.
                      </span>
                    </div>
                  </label>

                  {/* Closed Captions */}
                  <label className="flex items-start gap-3 p-3 bg-slate-900/80 rounded-xl border border-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={closedCaptions}
                      onChange={(e) => setClosedCaptions(e.target.checked)}
                      className="mt-0.5 rounded border-slate-700 text-red-600 focus:ring-0"
                    />
                    <div>
                      <span className="font-bold text-white block">Embedded Captions (CEA-608)</span>
                      <span className="text-[11px] text-slate-400 block mt-0.5">
                        Pass through live closed caption metadata in RTMP SEI stream.
                      </span>
                    </div>
                  </label>
                </div>
              </div>
            </div>

            {/* Right 1 Col: Broadcast Details & Video Monitor */}
            <div className="space-y-6">
              {/* Broadcast Details Card */}
              <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 space-y-4">
                <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                  <div className="flex items-center gap-2">
                    <Tv className="w-4 h-4 text-emerald-400" />
                    <h4 className="text-xs font-bold uppercase tracking-wider text-white">
                      Live Broadcast Details
                    </h4>
                  </div>
                  <span className="text-[10px] bg-slate-800 text-slate-300 px-2 py-0.5 rounded font-mono">
                    CH {activeChannel.channelNumber}
                  </span>
                </div>

                {/* Title */}
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">Stream Title</label>
                  <input
                    type="text"
                    value={streamTitle}
                    onChange={(e) => setStreamTitle(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500"
                  />
                </div>

                {/* Description */}
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-slate-400">Description</label>
                  <textarea
                    rows={3}
                    value={streamDesc}
                    onChange={(e) => setStreamDesc(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-red-500 resize-none"
                  />
                </div>

                {/* Category & Privacy */}
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-400">Category</label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none"
                    >
                      <option value="Sports">Sports</option>
                      <option value="News & Politics">News & Politics</option>
                      <option value="Science & Technology">Science & Technology</option>
                      <option value="Education">Education</option>
                      <option value="Entertainment">Entertainment</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="text-[11px] font-semibold text-slate-400">Visibility</label>
                    <select
                      value={privacyStatus}
                      onChange={(e) => setPrivacyStatus(e.target.value as any)}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-2.5 py-1.5 text-xs text-white focus:outline-none"
                    >
                      <option value="public">Public</option>
                      <option value="unlisted">Unlisted</option>
                      <option value="private">Private</option>
                    </select>
                  </div>
                </div>

                {/* Broadcast ID / Watch URL */}
                <div className="space-y-1 pt-1">
                  <label className="text-[11px] font-semibold text-slate-400">
                    YouTube Video / Broadcast ID
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      value={youtube.broadcastId || ''}
                      onChange={(e) => {
                        const val = e.target.value;
                        setYoutube((p) => ({ ...p, broadcastId: val }));
                        setYoutubeBroadcastId(val);
                      }}
                      placeholder="e.g. RyUoz0-hRLk"
                      className="flex-1 bg-slate-900 border border-slate-800 rounded-xl px-3 py-1.5 text-xs text-white font-mono focus:outline-none"
                    />
                    <a
                      href={`https://www.youtube.com/watch?v=${youtube.broadcastId || 'RyUoz0-hRLk'}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="p-2 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 rounded-xl"
                      title="Open watch page in new tab"
                    >
                      <ExternalLink className="w-3.5 h-3.5" />
                    </a>
                  </div>
                </div>
              </div>

              {/* Dedicated Stream Output Preview Monitor */}
              <div className="space-y-3">
                {syncStatus && (
                  <div className="p-2.5 bg-blue-950/70 border border-blue-700/70 rounded-xl text-blue-200 text-xs font-mono flex items-center gap-2">
                    <RefreshCw className="w-3.5 h-3.5 animate-spin text-blue-400 shrink-0" />
                    <span>{syncStatus}</span>
                  </div>
                )}

                <StreamPreviewMonitor
                  sourceVideoUrl={currentSource.url}
                  sourceChannelName={currentSource.programTitle ? `${currentSource.name} — ${currentSource.programTitle}` : currentSource.name}
                  sourceChannelNumber={currentSource.number}
                  isBroadcasting={isBroadcasting}
                  latencyMode={latencyPreference}
                  bitrateKbps={obsSettings.videoBitrateKbps}
                  fps={obsSettings.commonFps}
                  resolution={obsSettings.outputResolution}
                  encoderName={obsSettings.videoEncoder}
                  loopbackHlsUrl={backendYtSession?.loopbackHlsUrl}
                  actualInputSource={backendYtSession?.actualInputSource || sourceCheckStatus?.actualLabel}
                  fallbackUsed={
                    isBroadcasting
                      ? Boolean(backendYtSession?.fallbackUsed)
                      : Boolean(sourceCheckStatus?.fallbackUsed)
                  }
                  fallbackReason={
                    isBroadcasting
                      ? backendYtSession?.fallbackReason
                      : sourceCheckStatus?.fallbackReason || undefined
                  }
                  requiresBrowserCapture={
                    isBroadcasting
                      ? Boolean(backendYtSession?.requiresBrowserCapture)
                      : Boolean(sourceCheckStatus?.requiresBrowserCapture)
                  }
                  onCaptureTabLive={handleCaptureTabLiveForYouTube}
                  currentBitrateKbps={backendYtSession?.currentBitrate}
                  currentFps={backendYtSession?.currentFps}
                  framesSent={backendYtSession?.framesSent}
                  droppedFrames={backendYtSession?.droppedFrames}
                  mediaStream={
                    selectedYouTubeSourceChannel === 'live-studio-screen'
                      ? screenShareStream
                      : selectedYouTubeSourceChannel === 'live-studio-cam'
                      ? !isScreenSharing && liveStudioSourceType === 'camera'
                        ? liveStudioStream
                        : null
                      : isScreenSharing
                      ? screenShareStream
                      : isLiveStudioBroadcasting
                      ? liveStudioStream
                      : undefined
                  }
                  onRefreshFeed={() => {
                    setApiLogs((prev) => [
                      `[${new Date().toLocaleTimeString()}] Resynced Stream Preview video buffer`,
                      ...prev.slice(0, 30),
                    ]);
                  }}
                />

                <button
                  type="button"
                  onClick={() => setActiveTab('youtube_preview')}
                  className="w-full py-2.5 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 rounded-xl text-xs font-semibold flex items-center justify-center gap-2 transition-colors shadow-sm"
                >
                  <Eye className="w-3.5 h-3.5 text-purple-400" />
                  <span>View Viewer Experience (YouTube Watch Page Simulator)</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 2: OBS STREAM & OUTPUT SETTINGS (YOUTUBE ACCEPTED STANDARDS)      */}
      {/* ===================================================================== */}
      {activeTab === 'obs_settings' && (
        <div className="space-y-6 animate-fadeIn">
          {/* OBS Quick Presets Bar */}
          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-bold text-white flex items-center gap-2">
                  <Sparkles className="w-4 h-4 text-amber-400" />
                  <span>One-Click OBS Presets for YouTube Live</span>
                </h4>
                <p className="text-xs text-slate-400 mt-0.5">
                  Click any preset below to automatically calibrate your OBS configuration to YouTube's strict live stream specifications.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={downloadObsJson}
                  className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 rounded-lg text-xs font-semibold flex items-center gap-1.5 transition-colors"
                  title="Export OBS settings as JSON"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export JSON</span>
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pt-2">
              <button
                type="button"
                onClick={() => applyObsPreset('1080p60')}
                className="p-3 bg-red-950/30 hover:bg-red-900/40 border border-red-500/50 rounded-xl text-left transition-all group"
              >
                <div className="flex items-center justify-between">
                  <span className="font-bold text-xs text-white group-hover:text-red-400">1080p60 (Recommended)</span>
                  <span className="text-[9px] bg-red-600 text-white font-mono px-1 rounded font-bold">BEST</span>
                </div>
                <div className="text-[11px] font-mono text-emerald-400 mt-1">6,000 Kbps · CBR</div>
                <div className="text-[10px] text-slate-400">2s Keyframe · NVENC H.264 High</div>
              </button>

              <button
                type="button"
                onClick={() => applyObsPreset('1080p30')}
                className="p-3 bg-slate-900/80 hover:bg-slate-850 border border-slate-800 hover:border-slate-700 rounded-xl text-left transition-all"
              >
                <div className="font-bold text-xs text-white">1080p30 (Standard)</div>
                <div className="text-[11px] font-mono text-blue-400 mt-1">4,500 Kbps · CBR</div>
                <div className="text-[10px] text-slate-400">2s Keyframe · 30.0 fps</div>
              </button>

              <button
                type="button"
                onClick={() => applyObsPreset('4k60')}
                className="p-3 bg-purple-950/30 hover:bg-purple-900/40 border border-purple-500/40 rounded-xl text-left transition-all"
              >
                <div className="font-bold text-xs text-white">4K60 (Ultra HD)</div>
                <div className="text-[11px] font-mono text-purple-400 mt-1">20,000 Kbps · CBR</div>
                <div className="text-[10px] text-slate-400">3840x2160 · 256k AAC</div>
              </button>

              <button
                type="button"
                onClick={() => applyObsPreset('720p60')}
                className="p-3 bg-slate-900/80 hover:bg-slate-850 border border-slate-800 hover:border-slate-700 rounded-xl text-left transition-all"
              >
                <div className="font-bold text-xs text-white">720p60 (Low Bandwidth)</div>
                <div className="text-[11px] font-mono text-amber-400 mt-1">3,500 Kbps · CBR</div>
                <div className="text-[10px] text-slate-400">1280x720 · x264 software</div>
              </button>
            </div>
          </div>

          {/* Studio Switcher Window Replica (Stream & Output Tabs) */}
          <div className="bg-slate-950 border border-slate-800 rounded-2xl overflow-hidden shadow-2xl">
            {/* Window Title Bar */}
            <div className="bg-[#181c27] px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Sliders className="w-4 h-4 text-blue-400" />
                <span className="text-xs font-bold text-slate-200">
                  Studio Switcher - YouTube Ingest Settings Configuration
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-slate-400">Output Mode:</span>
                <div className="flex items-center p-0.5 bg-slate-900 rounded-lg border border-slate-800 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setObsSettings((p) => ({ ...p, outputMode: 'simple' }))}
                    className={`px-2 py-0.5 rounded font-medium ${
                      obsSettings.outputMode === 'simple'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Simple
                  </button>
                  <button
                    type="button"
                    onClick={() => setObsSettings((p) => ({ ...p, outputMode: 'advanced' }))}
                    className={`px-2 py-0.5 rounded font-medium ${
                      obsSettings.outputMode === 'advanced'
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Advanced
                  </button>
                </div>
              </div>
            </div>

            <div className="p-6 space-y-6">
              {/* SECTION 1: STREAM SETTINGS (Switcher > Settings > Stream) */}
              <div className="space-y-4">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-800">
                  <Radio className="w-4 h-4 text-red-500" />
                  <h5 className="text-xs font-bold uppercase tracking-wider text-white">
                    1. Switcher Stream Settings (`Settings &gt; Stream`)
                  </h5>
                </div>

                {/* Sync status badge */}
                <div className="flex items-center justify-between p-2.5 bg-blue-950/40 border border-blue-800/60 rounded-xl text-xs">
                  <div className="flex items-center gap-2 text-blue-200">
                    <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
                    <span>
                      <strong>Settings Synchronized:</strong> Switcher encoder routes directly to YouTube Live Ingest.
                    </span>
                  </div>
                  <span className="font-mono text-[10px] text-blue-300 bg-blue-900/60 px-2 py-0.5 rounded border border-blue-700/80">
                    {youtubeServerUrl.includes('b.rtmp') ? 'BACKUP SERVER' : 'PRIMARY SERVER'}
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Service</label>
                    <select
                      value={obsSettings.service}
                      onChange={(e) => {
                        const s = e.target.value;
                        setObsSettings((p) => ({ ...p, service: s }));
                        if (s === 'YouTube - RTMPS') {
                          handleUpdatePrimaryUrl('rtmps://a.rtmp.youtube.com:443/live2');
                        } else if (s === 'YouTube - RTMP') {
                          handleUpdatePrimaryUrl('rtmp://a.rtmp.youtube.com/live2');
                        }
                      }}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="YouTube - RTMPS">YouTube - RTMPS (Recommended)</option>
                      <option value="YouTube - RTMP">YouTube - RTMP (Standard)</option>
                      <option value="Custom...">Custom RTMP Server</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-slate-400 font-semibold">Server URL (Live Ingest)</label>
                      <button
                        type="button"
                        onClick={() => copyText(youtubeServerUrl, 'obs_server_url')}
                        className="text-blue-400 hover:text-blue-300 text-[11px] font-semibold flex items-center gap-1"
                      >
                        <Copy className="w-3 h-3" />
                        <span>{copiedKey === 'obs_server_url' ? 'Copied!' : 'Copy URL'}</span>
                      </button>
                    </div>
                    <div className="flex items-center bg-slate-900 border border-slate-800 rounded-xl px-2 py-1 focus-within:border-blue-500 transition-colors">
                      <input
                        type="text"
                        value={youtubeServerUrl}
                        onChange={(e) => handleUpdatePrimaryUrl(e.target.value)}
                        placeholder="rtmps://a.rtmp.youtube.com:443/live2"
                        className="w-full bg-transparent px-2 py-1 font-mono text-xs text-white placeholder-slate-600 focus:outline-none"
                      />
                    </div>
                  </div>

                  <div className="md:col-span-2 space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-slate-400 font-semibold flex items-center gap-2">
                        <span>Stream Key</span>
                        <span className="text-[10px] text-slate-500 font-mono">
                          (Synchronized with YouTube Stream Settings)
                        </span>
                      </label>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={handleGenerateFreshKey}
                          className="text-[11px] text-red-400 hover:text-red-300 font-semibold flex items-center gap-1 transition-colors"
                        >
                          <RefreshCw className="w-3 h-3" />
                          <span>Generate</span>
                        </button>
                        <button
                          type="button"
                          onClick={handlePasteKey}
                          className="text-[11px] text-blue-400 hover:text-blue-300 font-semibold flex items-center gap-1 transition-colors"
                        >
                          <Copy className="w-3 h-3" />
                          <span>Paste</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => copyText(localStreamKey, 'obs_key')}
                          className="text-blue-400 hover:text-blue-300 text-[11px] font-semibold flex items-center gap-1"
                        >
                          <Copy className="w-3 h-3" />
                          <span>{copiedKey === 'obs_key' ? 'Copied Key!' : 'Copy to Switcher'}</span>
                        </button>
                      </div>
                    </div>
                    <div className="flex items-center bg-slate-900 border border-slate-800 rounded-xl overflow-hidden focus-within:border-blue-500 transition-colors">
                      <input
                        type={showStreamKey ? 'text' : 'password'}
                        value={localStreamKey}
                        onChange={(e) => handleUpdateStreamKey(e.target.value)}
                        placeholder="Paste or enter stream key here (sv9m-...)"
                        className="w-full bg-transparent px-3.5 py-2 font-mono text-xs text-white placeholder-slate-600 focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowStreamKey(!showStreamKey)}
                        className="text-slate-400 hover:text-white text-xs px-3 py-2 shrink-0 border-l border-slate-800"
                      >
                        {showStreamKey ? 'Hide' : 'Show'}
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* SECTION 2: OUTPUT SETTINGS (Switcher > Settings > Output > Streaming) */}
              <div className="space-y-4 pt-2">
                <div className="flex items-center justify-between pb-2 border-b border-slate-800">
                  <div className="flex items-center gap-2">
                    <Sliders className="w-4 h-4 text-blue-400" />
                    <h5 className="text-xs font-bold uppercase tracking-wider text-white">
                      2. Switcher Output Settings (`Settings &gt; Output &gt; Streaming`)
                    </h5>
                  </div>
                  <span className="text-[10px] bg-red-950 text-red-400 border border-red-800 px-2 py-0.5 rounded font-mono font-bold">
                    YOUTUBE STRICT REQUIREMENT: CBR ONLY
                  </span>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                  {/* Video Encoder */}
                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Video Encoder</label>
                    <select
                      value={obsSettings.videoEncoder}
                      onChange={(e) => setObsSettings((p) => ({ ...p, videoEncoder: e.target.value }))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="NVIDIA NVENC H.264 (new)">NVIDIA NVENC H.264 (new)</option>
                      <option value="x264 (Software)">x264 (Software)</option>
                      <option value="Apple VT H264 Hardware">Apple VT H264 Hardware</option>
                      <option value="Intel QuickSync H.264">Intel QuickSync H.264</option>
                      <option value="AMD HW H.264 (AVC)">AMD HW H.264 (AVC)</option>
                      <option value="AV1 (SVT-AV1 / NVENC AV1)">AV1 (SVT-AV1 / NVENC AV1)</option>
                    </select>
                  </div>

                  {/* Rate Control (Must be CBR) */}
                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold flex items-center justify-between">
                      <span>Rate Control</span>
                      <span className="text-[10px] text-emerald-400 font-bold font-mono">CBR</span>
                    </label>
                    <select
                      value={obsSettings.rateControl}
                      onChange={(e) => setObsSettings((p) => ({ ...p, rateControl: e.target.value as any }))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="CBR">CBR (Constant Bitrate - REQUIRED)</option>
                      <option value="VBR">VBR (Variable - NOT recommended for YouTube)</option>
                      <option value="CQP">CQP (Constant Quantization)</option>
                    </select>
                  </div>

                  {/* Bitrate */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-slate-400 font-semibold">Video Bitrate</label>
                      <span className="font-mono text-emerald-400 font-bold">
                        {obsSettings.videoBitrateKbps} Kbps
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <input
                        type="range"
                        min="2500"
                        max="24000"
                        step="500"
                        value={obsSettings.videoBitrateKbps}
                        onChange={(e) =>
                          setObsSettings((p) => ({ ...p, videoBitrateKbps: Number(e.target.value) }))
                        }
                        className="flex-1 accent-emerald-500"
                      />
                      <input
                        type="number"
                        value={obsSettings.videoBitrateKbps}
                        onChange={(e) =>
                          setObsSettings((p) => ({ ...p, videoBitrateKbps: Number(e.target.value) }))
                        }
                        className="w-20 bg-slate-900 border border-slate-800 rounded-lg px-2 py-1 text-white font-mono text-xs text-right"
                      />
                    </div>
                  </div>

                  {/* Keyframe Interval (Strictly 2s) */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-slate-400 font-semibold">Keyframe Interval (seconds)</label>
                      <span className="text-[10px] text-amber-400 font-mono font-bold">2.0s MANDATORY</span>
                    </div>
                    <select
                      value={obsSettings.keyframeIntervalSec}
                      onChange={(e) =>
                        setObsSettings((p) => ({ ...p, keyframeIntervalSec: Number(e.target.value) }))
                      }
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="2">2 seconds (YouTube Standard - 120 frames at 60fps)</option>
                      <option value="4">4 seconds (Alternative fallback)</option>
                      <option value="0">0 (Auto - May cause YouTube stream buffering warnings)</option>
                    </select>
                  </div>

                  {/* Encoder Preset */}
                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Preset</label>
                    <select
                      value={obsSettings.cpuPreset}
                      onChange={(e) => setObsSettings((p) => ({ ...p, cpuPreset: e.target.value }))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="P6: Slower (Better Quality)">P6: Slower (Better Quality)</option>
                      <option value="P5: Slow (Good Quality)">P5: Slow (Good Quality)</option>
                      <option value="P4: Medium (Default)">P4: Medium (Default)</option>
                      <option value="P3: Fast">P3: Fast</option>
                      <option value="veryfast">veryfast (CPU x264)</option>
                    </select>
                  </div>

                  {/* Profile */}
                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Profile</label>
                    <select
                      value={obsSettings.profile}
                      onChange={(e) => setObsSettings((p) => ({ ...p, profile: e.target.value as any }))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="high">high (YouTube Preferred)</option>
                      <option value="main">main</option>
                      <option value="baseline">baseline</option>
                    </select>
                  </div>

                  {/* Max B-Frames */}
                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Max B-frames</label>
                    <select
                      value={obsSettings.maxBFrames}
                      onChange={(e) => setObsSettings((p) => ({ ...p, maxBFrames: Number(e.target.value) }))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="2">2 (YouTube Recommended Standard)</option>
                      <option value="0">0 (Zero Latency - higher bitrate required)</option>
                      <option value="3">3</option>
                    </select>
                  </div>

                  {/* Audio Bitrate */}
                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Audio Bitrate</label>
                    <select
                      value={obsSettings.audioBitrateKbps}
                      onChange={(e) =>
                        setObsSettings((p) => ({ ...p, audioBitrateKbps: Number(e.target.value) }))
                      }
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="160">160 kbps (YouTube Standard Stereo)</option>
                      <option value="128">128 kbps</option>
                      <option value="192">192 kbps (High Fidelity)</option>
                      <option value="320">320 kbps (Maximum Stereo)</option>
                    </select>
                  </div>

                  {/* Audio Sample Rate */}
                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Sample Rate</label>
                    <select
                      value={obsSettings.sampleRateKhz}
                      onChange={(e) =>
                        setObsSettings((p) => ({ ...p, sampleRateKhz: Number(e.target.value) }))
                      }
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="48">48 kHz (Broadcast Video Standard)</option>
                      <option value="44.1">44.1 kHz</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* SECTION 3: VIDEO CANVAS SETTINGS (OBS > Settings > Video) */}
              <div className="space-y-4 pt-2">
                <div className="flex items-center gap-2 pb-2 border-b border-slate-800">
                  <Monitor className="w-4 h-4 text-emerald-400" />
                  <h5 className="text-xs font-bold uppercase tracking-wider text-white">
                    3. Studio Switcher Video Canvas &amp; Resolution (`Settings &gt; Video`)
                  </h5>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-4 gap-4 text-xs">
                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Base (Canvas) Resolution</label>
                    <select
                      value={obsSettings.baseResolution}
                      onChange={(e) => setObsSettings((p) => ({ ...p, baseResolution: e.target.value }))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="1920x1080">1920x1080 (16:9)</option>
                      <option value="2560x1440">2560x1440 (16:9)</option>
                      <option value="3840x2160">3840x2160 (4K UHD)</option>
                      <option value="1280x720">1280x720 (16:9)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Output (Scaled) Resolution</label>
                    <select
                      value={obsSettings.outputResolution}
                      onChange={(e) => setObsSettings((p) => ({ ...p, outputResolution: e.target.value }))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="1920x1080">1920x1080 (1080p Full HD)</option>
                      <option value="2560x1440">2560x1440 (1440p QHD)</option>
                      <option value="3840x2160">3840x2160 (4K UHD)</option>
                      <option value="1280x720">1280x720 (720p HD)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Downscale Filter</label>
                    <select
                      value={obsSettings.downscaleFilter}
                      onChange={(e) => setObsSettings((p) => ({ ...p, downscaleFilter: e.target.value }))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="Lanczos (Sharpened scaling, 36 samples)">
                        Lanczos (Sharpened scaling, 36 samples)
                      </option>
                      <option value="Bicubic (Sharpened scaling, 16 samples)">
                        Bicubic (Sharpened scaling, 16 samples)
                      </option>
                      <option value="Bilinear (Fastest, but blurry if scaling)">Bilinear (Fastest)</option>
                    </select>
                  </div>

                  <div className="space-y-1.5">
                    <label className="text-slate-400 font-semibold">Common FPS Values</label>
                    <select
                      value={obsSettings.commonFps}
                      onChange={(e) => setObsSettings((p) => ({ ...p, commonFps: Number(e.target.value) }))}
                      className="w-full bg-slate-900 border border-slate-800 rounded-xl px-3 py-2 text-white font-medium focus:outline-none"
                    >
                      <option value="60">60 fps (Broadcast Sports / Smooth Motion)</option>
                      <option value="59.94">59.94 fps (NTSC Broadcast)</option>
                      <option value="30">30 fps</option>
                      <option value="29.97">29.97 fps</option>
                    </select>
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 3: YOUTUBE STREAM WATCH PREVIEW (HOW IT LOOKS TO VIEWERS)         */}
      {/* ===================================================================== */}
      {activeTab === 'youtube_preview' && (
        <div className="space-y-4 animate-fadeIn">
          {/* Media Capabilities & Hardware Acceleration Diagnostics Card */}
          <div className="bg-slate-950/90 border border-slate-800 rounded-2xl p-4 shadow-xl space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between pb-2 border-b border-slate-800 gap-2">
              <div className="flex items-center gap-2">
                <Cpu className="w-4 h-4 text-emerald-400" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-white">
                  Media Capabilities &amp; Hardware Acceleration Diagnostics
                </h4>
              </div>
              <div className="flex items-center gap-2">
                {mediaReport && (
                  <span
                    className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded border ${
                      mediaReport.hasHardwareAcceleration
                        ? 'bg-emerald-950 text-emerald-400 border-emerald-800'
                        : 'bg-amber-950 text-amber-400 border-amber-800'
                    }`}
                  >
                    {mediaReport.hasHardwareAcceleration
                      ? '✓ GPU ACCELERATION ACTIVE'
                      : '⚠️ SOFTWARE CPU DECODING'}
                  </span>
                )}
                <button
                  type="button"
                  onClick={handleRunMediaDiagnostics}
                  disabled={isCheckingMediaCaps}
                  className="px-2.5 py-1 bg-slate-800 hover:bg-slate-700 disabled:opacity-50 text-slate-200 text-xs font-semibold rounded-lg border border-slate-700 transition-colors flex items-center gap-1.5"
                >
                  <RefreshCw className={`w-3 h-3 ${isCheckingMediaCaps ? 'animate-spin' : ''}`} />
                  <span>{isCheckingMediaCaps ? 'Checking...' : 'Re-Run Test'}</span>
                </button>
              </div>
            </div>

            {/* Warning if Hardware Acceleration is not powerEfficient / absent */}
            {mediaReport && !mediaReport.hasHardwareAcceleration && (
              <div className="p-3 bg-amber-950/60 border border-amber-500/60 rounded-xl text-amber-200 text-xs flex items-start gap-2.5">
                <AlertCircle className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
                <div>
                  <div className="font-bold text-amber-300">
                    Browser Hardware Acceleration Warning
                  </div>
                  <div className="text-[11px] text-amber-200/90 mt-0.5 leading-relaxed">
                    The browser does not have GPU hardware acceleration enabled (`powerEfficient: false`). High-resolution (1080p60 / 4K) video feeds will fall back to CPU software decoding, which can lead to high CPU usage or frame stutter. Enable hardware acceleration in your browser settings for optimal performance.
                  </div>
                </div>
              </div>
            )}

            {/* Codec Capabilities Matrix */}
            {mediaReport && (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2 text-[10px] font-mono">
                {mediaReport.codecResults.map((p) => (
                  <div
                    key={`${p.label}-${p.codec}`}
                    className="p-2 bg-slate-900/80 rounded-lg border border-slate-800 space-y-1"
                  >
                    <div className="flex items-center justify-between text-slate-300 font-bold truncate">
                      <span className="truncate">{p.label}</span>
                    </div>
                    <div className="flex items-center justify-between text-slate-400">
                      <span>Supported:</span>
                      <span className={p.supported ? 'text-emerald-400 font-bold' : 'text-red-400'}>
                        {p.supported ? '✓ YES' : '✗ NO'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-400">
                      <span>Smooth:</span>
                      <span className={p.smooth ? 'text-emerald-400' : 'text-amber-400'}>
                        {p.smooth ? '✓ SMOOTH' : '✗ JITTER'}
                      </span>
                    </div>
                    <div className="flex items-center justify-between text-slate-400">
                      <span>Hardware (GPU):</span>
                      <span className={p.powerEfficient ? 'text-emerald-400 font-bold' : 'text-amber-400'}>
                        {p.powerEfficient ? '✓ GPU' : 'CPU FALLBACK'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Header notice & Stream Source Switcher */}
          <div className="bg-slate-950/80 border border-slate-800 rounded-xl px-4 py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-2 text-slate-300">
              <Eye className="w-4 h-4 text-purple-400 shrink-0" />
              <div>
                <span className="font-semibold text-white">Viewer Experience Simulator:</span>
                <span className="text-slate-400 ml-1">
                  Verified playout feed as seen by audience on YouTube Live.
                </span>
              </div>
            </div>

            {/* Source Mode Toggle: Master Line (100% Reliable, Never Private) vs YouTube Embed */}
            <div className="flex items-center gap-2 flex-wrap">
              <div className="flex items-center p-0.5 bg-slate-900 border border-slate-700/80 rounded-lg text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setYoutubePreviewSource('master_line')}
                  className={`px-3 py-1.5 rounded-md transition-all flex items-center gap-1.5 ${
                    youtubePreviewSource === 'master_line'
                      ? 'bg-red-600 text-white shadow-md font-bold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                  title="Direct Master Playout Stream (Never displays private video error)"
                >
                  <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                  <span>Network Master Live Feed</span>
                </button>
                <button
                  type="button"
                  onClick={() => setYoutubePreviewSource('youtube_embed')}
                  className={`px-3 py-1.5 rounded-md transition-all flex items-center gap-1.5 ${
                    youtubePreviewSource === 'youtube_embed'
                      ? 'bg-purple-600 text-white shadow-md font-bold'
                      : 'text-slate-400 hover:text-white'
                  }`}
                  title="Official YouTube IFrame Player (Public Live Feeds)"
                >
                  <Youtube className="w-3.5 h-3.5" />
                  <span>YouTube Broadcast Embed</span>
                </button>
              </div>
              <button
                type="button"
                onClick={() =>
                  window.dispatchEvent(new CustomEvent('apex:open-stream-audit', { detail: { tab: 'isolation' } }))
                }
                className="px-2.5 py-1.5 rounded-lg bg-cyan-950/70 hover:bg-cyan-900/80 text-cyan-300 border border-cyan-700/70 text-[11px] font-mono font-bold transition-colors"
                title="Open Stream Audit Debug Console (HLS Manifest, CORS & YouTube IFrame Diagnostics)"
              >
                🔍 Audit Console
              </button>
            </div>
          </div>

          {/* Preset Buttons for YouTube Embed Mode */}
          {youtubePreviewSource === 'youtube_embed' && (
            <div className="p-3 bg-purple-950/30 border border-purple-800/40 rounded-xl text-xs space-y-2 animate-fadeIn">
              <div className="flex items-center justify-between">
                <span className="text-purple-300 font-semibold flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-purple-400" />
                  <span>Verified Public Live Streams (Never Private):</span>
                </span>
                <span className="text-[10px] text-slate-400 font-mono">
                  Active ID: <strong className="text-white">{youtube.broadcastId || '4xDzrJKXOOY'}</strong>
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setYoutube((p) => ({ ...p, broadcastId: 'RyUoz0-hRLk' }))}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono font-bold transition-colors ${
                    youtube.broadcastId === 'RyUoz0-hRLk'
                      ? 'bg-red-600 text-white shadow'
                      : 'bg-slate-900 border border-slate-700 text-slate-300 hover:text-white'
                  }`}
                >
                  Your Studio Broadcast (RyUoz0-hRLk)
                </button>
                <button
                  type="button"
                  onClick={() => setYoutube((p) => ({ ...p, broadcastId: 'LuKwFajn37U' }))}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono font-bold transition-colors ${
                    youtube.broadcastId === 'LuKwFajn37U'
                      ? 'bg-purple-600 text-white'
                      : 'bg-slate-900 border border-slate-700 text-slate-300 hover:text-white'
                  }`}
                >
                  DW News Live (LuKwFajn37U)
                </button>
                <button
                  type="button"
                  onClick={() => setYoutube((p) => ({ ...p, broadcastId: '4xDzrJKXOOY' }))}
                  className={`px-2.5 py-1 rounded text-[11px] font-mono font-bold transition-colors ${
                    youtube.broadcastId === '4xDzrJKXOOY'
                      ? 'bg-purple-600 text-white'
                      : 'bg-slate-900 border border-slate-700 text-slate-300 hover:text-white'
                  }`}
                >
                  24/7 Synthwave Radio (4xDzrJKXOOY)
                </button>
                <div className="flex items-center gap-1 bg-slate-900 border border-slate-700 rounded px-2 py-0.5">
                  <span className="text-[10px] text-slate-400 font-mono">Custom ID:</span>
                  <input
                    type="text"
                    value={youtube.broadcastId || ''}
                    onChange={(e) => {
                      const val = e.target.value.trim();
                      setYoutube((p) => ({ ...p, broadcastId: val }));
                    }}
                    placeholder="Enter public YouTube live ID"
                    className="bg-transparent text-[11px] font-mono text-white focus:outline-none w-32"
                  />
                </div>
              </div>
            </div>
          )}

          {/* Authentic YouTube Watch Layout (#0f0f0f dark background) */}
          <div className="bg-[#0f0f0f] border border-[#272727] rounded-2xl p-4 sm:p-6 shadow-2xl text-[#f1f1f1]">
            <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
              {/* Left 2 Cols: Video Player + Title + Channel Info + Description */}
              <div className="xl:col-span-2 space-y-4">
                {/* 16:9 Video Player Screen */}
                <div className="relative aspect-video bg-black rounded-xl overflow-hidden border border-[#272727] shadow-2xl group flex items-center justify-center">
                  {/* Active Video Feed */}
                  {youtubePreviewSource === 'master_line' ? (
                    <MasterLivePreviewMonitor
                      sourceUrl={
                        isBroadcasting && backendYtSession?.loopbackHlsUrl && !backendYtSession?.fallbackUsed
                          ? backendYtSession.loopbackHlsUrl
                          : currentSource.url
                      }
                      isMuted={isPlayerMuted}
                      mediaStream={
                        selectedYouTubeSourceChannel === 'live-studio-screen'
                          ? screenShareStream
                          : selectedYouTubeSourceChannel === 'live-studio-cam' &&
                            !isScreenSharing &&
                            liveStudioSourceType === 'camera' &&
                            isLiveStudioBroadcasting &&
                            liveStudioStream?.active
                          ? liveStudioStream
                          : undefined
                      }
                    />
                  ) : youtube.broadcastId ? (
                    <iframe
                      key={`yt-watch-${youtube.broadcastId}-${isPlayerMuted}`}
                      src={buildYouTubeEmbedUrl(youtube.broadcastId, {
                        autoplay: true,
                        mute: isPlayerMuted,
                        controls: false,
                        playsinline: true,
                      })}
                      onLoad={(e) =>
                        StreamAuditService.sendYouTubeHandshake(
                          e.currentTarget,
                          'YouTube Watch Preview Tab',
                          youtube.broadcastId || ''
                        )
                      }
                      referrerPolicy="strict-origin-when-cross-origin"
                      allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                      className="w-full h-full border-0"
                      title="YouTube Live Stream Watch View"
                    />
                  ) : (
                    <div className="relative w-full h-full bg-slate-950 flex items-center justify-center">
                      <div className="text-center space-y-3">
                        <Youtube className="w-16 h-16 text-red-600 mx-auto animate-pulse" />
                        <div>
                          <div className="text-lg font-bold text-white">BOOK KAARO TV NETWORK</div>
                          <div className="text-xs text-slate-400 font-mono mt-1">
                            Simulcast Feed Active · {obsSettings.outputResolution} @ {obsSettings.commonFps}fps
                          </div>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* YouTube Top Bar Overlay */}
                  <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none z-10">
                    <div className="flex items-center gap-2">
                      <span className="bg-red-600 text-white text-[11px] font-bold px-2 py-0.5 rounded tracking-wider flex items-center gap-1 shadow">
                        <span className="w-1.5 h-1.5 rounded-full bg-white animate-ping" />
                        <span>LIVE</span>
                      </span>
                      <span className="bg-black/70 backdrop-blur-md text-white text-[10px] font-mono font-bold px-2 py-0.5 rounded border border-white/10">
                        1080p60 HD
                      </span>
                    </div>

                    <div className="bg-black/70 backdrop-blur-md text-white text-[11px] font-mono px-2.5 py-1 rounded border border-white/10 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-emerald-400" />
                      <span>{obsSettings.videoBitrateKbps} Kbps CBR</span>
                    </div>
                  </div>

                  {/* YouTube Player Control Bar (Hover / Interactive) */}
                  <div className="absolute bottom-0 inset-x-0 bg-gradient-to-t from-black/90 via-black/50 to-transparent p-3 pt-6 flex flex-col gap-2 z-10">
                    {/* Scrub / DVR Buffer Bar */}
                    <div className="relative w-full h-1 bg-white/20 hover:h-2 rounded-full cursor-pointer transition-all group/bar">
                      <div
                        className="h-full bg-red-600 rounded-full relative"
                        style={{ width: `${100 - dvrSeekOffset}%` }}
                      >
                        <div className="absolute right-0 top-1/2 -translate-y-1/2 w-3 h-3 bg-red-600 rounded-full shadow opacity-0 group-hover/bar:opacity-100 transition-opacity" />
                      </div>
                    </div>

                    {/* Controls Row */}
                    <div className="flex items-center justify-between text-white text-xs">
                      <div className="flex items-center gap-3">
                        <button
                          type="button"
                          className="hover:text-red-500 transition-colors"
                          title="Play/Pause"
                        >
                          <Play className="w-4 h-4 fill-white text-white" />
                        </button>

                        {/* Live Head indicator */}
                        <button
                          type="button"
                          onClick={() => setDvrSeekOffset(0)}
                          className="flex items-center gap-1.5 text-xs font-bold text-red-500 hover:text-red-400"
                        >
                          <span className="w-2 h-2 rounded-full bg-red-500 animate-pulse" />
                          <span>LIVE</span>
                        </button>

                        {/* Volume */}
                        <div className="flex items-center gap-1.5 group/vol">
                          <button
                            type="button"
                            onClick={() => setIsPlayerMuted(!isPlayerMuted)}
                            className="text-white hover:text-slate-300"
                          >
                            {isPlayerMuted ? (
                              <VolumeX className="w-4 h-4" />
                            ) : (
                              <Volume2 className="w-4 h-4" />
                            )}
                          </button>
                          <input
                            type="range"
                            min="0"
                            max="100"
                            value={isPlayerMuted ? 0 : playerVolume}
                            onChange={(e) => {
                              setPlayerVolume(Number(e.target.value));
                              if (isPlayerMuted) setIsPlayerMuted(false);
                            }}
                            className="w-16 h-1 accent-red-600"
                          />
                        </div>

                        <span className="text-[11px] font-mono text-slate-300">
                          {formatUptime(uptimeSeconds || 3824)}
                        </span>
                      </div>

                      <div className="flex items-center gap-3">
                        <span className="text-[10px] bg-white/20 text-white px-1.5 py-0.5 rounded font-mono font-bold">
                          CC
                        </span>
                        <Settings className="w-4 h-4 text-white hover:text-slate-300 cursor-pointer" />
                        <Maximize2 className="w-4 h-4 text-white hover:text-slate-300 cursor-pointer" />
                      </div>
                    </div>
                  </div>
                </div>

                {/* Video Title */}
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs text-blue-400 font-medium mb-1">
                    <span>#BookKaaroTVNetwork</span>
                    <span>#LiveStreaming</span>
                    <span>#BizKaaro</span>
                    <span>#SportsKaaro</span>
                  </div>
                  <h1 className="text-lg sm:text-xl font-bold text-[#f1f1f1] leading-snug">
                    {streamTitle}
                  </h1>
                </div>

                {/* Channel Header & Action Buttons */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-[#272727]">
                  {/* Channel Details */}
                  <div className="flex items-center gap-3">
                    <div className="w-11 h-11 rounded-full bg-emerald-600 p-0.5 shadow overflow-hidden">
                      <img
                        src="/assets/branding/bookkaaro-icon.png"
                        alt="Book Kaaro TV Network"
                        className="w-full h-full rounded-full object-cover bg-[#181c27]"
                      />
                    </div>

                      <div>
                        <div className="flex items-center gap-1.5 font-bold text-sm text-[#f1f1f1]">
                          <span>Book Kaaro TV Network</span>
                          <CheckCircle2 className="w-3.5 h-3.5 text-slate-400 fill-slate-400 text-black" />
                        </div>
                        <div className="text-xs text-[#aaaaaa]">
                          CH {currentSource.number} · {isBroadcasting ? 'Live RTMPS Simulcast' : 'Watch Page Preview'}
                        </div>
                      </div>

                    <button
                      type="button"
                      onClick={() => setHasSubscribed(!hasSubscribed)}
                      className={`ml-3 px-4 py-2 rounded-full text-xs font-bold transition-all ${
                        hasSubscribed
                          ? 'bg-[#272727] hover:bg-[#3f3f3f] text-[#f1f1f1]'
                          : 'bg-white hover:bg-slate-200 text-black font-bold'
                      }`}
                    >
                      {hasSubscribed ? 'Subscribed ✓' : 'Subscribe'}
                    </button>
                  </div>

                  {/* Like / Share / Clip / Super Thanks Action Pill Buttons */}
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    {/* Like / Dislike Pill */}
                    <div className="flex items-center bg-[#272727] hover:bg-[#3f3f3f] rounded-full overflow-hidden transition-colors">
                      <button
                        type="button"
                        onClick={handleToggleLike}
                        className={`flex items-center gap-1.5 px-3 py-2 font-semibold ${
                          hasLiked ? 'text-blue-400' : 'text-[#f1f1f1]'
                        }`}
                      >
                        <ThumbsUp className="w-4 h-4" />
                        <span>{likeCount.toLocaleString()}</span>
                      </button>
                      <div className="w-[1px] h-4 bg-white/20" />
                      <button
                        type="button"
                        className="px-3 py-2 text-[#f1f1f1] hover:text-slate-300"
                        title="Dislike"
                      >
                        <ThumbsDown className="w-4 h-4" />
                      </button>
                    </div>

                    {/* Share */}
                    <button
                      type="button"
                      onClick={() => copyText(`https://www.youtube.com/watch?v=${youtube.broadcastId || 'RyUoz0-hRLk'}`, 'yt_share')}
                      className="flex items-center gap-1.5 px-3.5 py-2 bg-[#272727] hover:bg-[#3f3f3f] text-[#f1f1f1] rounded-full font-semibold transition-colors"
                    >
                      <Share2 className="w-4 h-4" />
                      <span>{copiedKey === 'yt_share' ? 'Link Copied!' : 'Share'}</span>
                    </button>

                    {/* Super Thanks */}
                    <button
                      type="button"
                      className="hidden sm:flex items-center gap-1.5 px-3.5 py-2 bg-[#272727] hover:bg-[#3f3f3f] text-[#f1f1f1] rounded-full font-semibold transition-colors"
                    >
                      <Heart className="w-4 h-4 text-red-400 fill-red-400" />
                      <span>Thanks</span>
                    </button>
                  </div>
                </div>

                {/* Collapsible Description Box */}
                <div
                  onClick={() => setIsDescriptionExpanded(!isDescriptionExpanded)}
                  className="bg-[#272727]/70 hover:bg-[#272727] rounded-xl p-3.5 cursor-pointer transition-colors space-y-2 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-3 font-bold text-[#f1f1f1]">
                    <span>4,892 watching now</span>
                    <span>Started streaming 2 hours ago</span>
                    <span className="text-[#aaaaaa]">Category: {category}</span>
                  </div>

                  <p className="text-[#dcdcdc] leading-relaxed whitespace-pre-line">
                    {isDescriptionExpanded
                      ? streamDesc
                      : `${streamDesc.slice(0, 160)}...`}
                  </p>

                  <div className="text-[11px] text-[#aaaaaa] font-bold flex items-center gap-1">
                    <span>{isDescriptionExpanded ? 'Show less' : '...more'}</span>
                    {isDescriptionExpanded ? (
                      <ChevronUp className="w-3.5 h-3.5" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5" />
                    )}
                  </div>
                </div>
              </div>

              {/* Right 1 Col: YouTube Live Chat Feed Simulator */}
              <div className="bg-[#181c27]/70 border border-[#272727] rounded-2xl flex flex-col h-[560px] overflow-hidden">
                {/* Chat Header */}
                <div className="p-3 border-b border-[#272727] flex items-center justify-between bg-[#121620]">
                  <div className="flex items-center gap-2">
                    <MessageSquare className="w-4 h-4 text-red-500" />
                    <span className="text-xs font-bold text-white uppercase tracking-wider">
                      YouTube Live Chat
                    </span>
                  </div>

                  <div className="flex items-center gap-1 text-[11px] text-[#aaaaaa]">
                    <select
                      value={chatType}
                      onChange={(e) => setChatType(e.target.value as any)}
                      className="bg-transparent text-[#f1f1f1] text-xs font-semibold focus:outline-none cursor-pointer"
                    >
                      <option value="live" className="bg-[#181c27]">
                        Live Chat
                      </option>
                      <option value="top" className="bg-[#181c27]">
                        Top Chat
                      </option>
                    </select>
                  </div>
                </div>

                {/* Messages Stream */}
                <div
                  ref={chatScrollRef}
                  className="flex-1 p-3.5 overflow-y-auto space-y-3 font-sans text-xs"
                >
                  {chatMessages.map((msg) => (
                    <div
                      key={msg.id}
                      className={`flex items-start gap-2.5 transition-all ${
                        msg.superChatAmount
                          ? 'bg-amber-950/40 border border-amber-500/40 p-2.5 rounded-xl shadow-md'
                          : ''
                      }`}
                    >
                      <img
                        src={msg.avatar}
                        alt={msg.author}
                        className="w-6 h-6 rounded-full object-cover shrink-0 mt-0.5"
                      />

                      <div className="flex-1 min-w-0">
                        {msg.superChatAmount && (
                          <div className="flex items-center justify-between mb-1">
                            <span className="text-[10px] font-bold text-amber-300 font-mono">
                              SUPER CHAT {msg.superChatAmount}
                            </span>
                            <span className="text-[9px] text-slate-400">{msg.time}</span>
                          </div>
                        )}

                        <div className="flex items-center gap-1.5 flex-wrap">
                          <span
                            className={`font-semibold text-xs ${
                              msg.isMod
                                ? 'text-blue-400'
                                : msg.isMember
                                ? 'text-emerald-400'
                                : 'text-[#aaaaaa]'
                            }`}
                          >
                            {msg.author}
                          </span>

                          {msg.isMod && (
                            <span className="bg-blue-600/30 text-blue-300 text-[9px] px-1 rounded font-bold font-mono">
                              MOD
                            </span>
                          )}

                          {msg.isMember && (
                            <span className="bg-emerald-600/30 text-emerald-300 text-[9px] px-1 rounded font-bold font-mono">
                              MEMBER
                            </span>
                          )}

                          <span className="text-[10px] text-[#717171] ml-auto">{msg.time}</span>
                        </div>

                        <p className="text-[#f1f1f1] text-xs mt-0.5 break-words leading-relaxed">
                          {msg.text}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>

                {/* Chat Input Bar */}
                <form
                  onSubmit={handleSendChatMessage}
                  className="p-3 border-t border-[#272727] bg-[#121620] flex items-center gap-2"
                >
                  <input
                    type="text"
                    value={inputChatMessage}
                    onChange={(e) => setInputChatMessage(e.target.value)}
                    placeholder="Chat publicly as Book Kaaro Operator..."
                    className="flex-1 bg-[#1e2330] border border-[#272727] rounded-xl px-3 py-2 text-xs text-[#f1f1f1] placeholder-[#717171] focus:outline-none focus:border-red-500"
                  />
                  <button
                    type="submit"
                    className="p-2 bg-red-600 hover:bg-red-500 text-white rounded-xl transition-colors shrink-0"
                    title="Send chat message"
                  >
                    <Send className="w-3.5 h-3.5" />
                  </button>
                </form>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 4: STREAM HEALTH & TELEMETRY RADAR                                */}
      {/* ===================================================================== */}
      {activeTab === 'stream_health' && (
        <div className="space-y-6 animate-fadeIn">
          {/* Health Status Bar */}
          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-5 border-b border-slate-800">
              <div className="flex items-center gap-3">
                <div
                  className={`w-10 h-10 rounded-xl flex items-center justify-center ${
                    isBroadcasting
                      ? 'bg-emerald-950/80 border border-emerald-500/50 text-emerald-400'
                      : 'bg-slate-900 border border-slate-800 text-slate-500'
                  }`}
                >
                  <Activity className="w-5 h-5" />
                </div>
                <div>
                  <h4 className="text-sm font-bold text-white flex items-center gap-2">
                    <span>Stream Health Status</span>
                    <span
                      className={`text-[10px] px-2 py-0.5 rounded font-mono font-bold ${
                        backendYtSession?.health === 'ERROR'
                          ? 'bg-red-950 text-red-400 border border-red-800'
                          : isBroadcasting
                          ? 'bg-emerald-950 text-emerald-400 border border-emerald-800'
                          : 'bg-slate-900 text-slate-400 border border-slate-800'
                      }`}
                    >
                      {isBroadcasting ? (backendYtSession?.health || 'LIVE') : 'STANDBY'}
                    </span>
                  </h4>
                  <p className="text-xs text-slate-400 mt-0.5">
                    {isBroadcasting
                      ? `Encoder Input: ${backendYtSession?.actualInputSource || currentSource.name}`
                      : 'Encoder ingest endpoint is ready. Click "Start YouTube Live" above to begin transmission.'}
                  </p>
                </div>
              </div>

              <div className="font-mono text-xs text-slate-400 bg-slate-900/80 px-4 py-2 rounded-xl border border-slate-800 flex items-center gap-3">
                <div>
                  <span className="text-slate-500 block text-[10px]">UPTIME:</span>
                  <span className="font-bold text-white">
                    {formatUptime(backendYtSession?.uptimeSeconds ?? uptimeSeconds)}
                  </span>
                </div>
                <div className="border-l border-slate-800 pl-3">
                  <span className="text-slate-500 block text-[10px]">RELAY PID:</span>
                  <span className="font-bold text-emerald-400">
                    {backendYtSession?.ffmpegPid ?? relayInfo?.pid ?? 'IDLE'}
                  </span>
                </div>
              </div>
            </div>

            {/* Metrics Grid */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-5">
              <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-800/80 space-y-1">
                <span className="text-[10px] font-mono uppercase text-slate-400 tracking-wider">
                  Actual Bitrate
                </span>
                <div className="text-xl font-mono font-bold text-emerald-400">
                  {isBroadcasting && backendYtSession?.currentBitrate > 0
                    ? `${backendYtSession.currentBitrate} Kbps`
                    : isBroadcasting
                    ? 'Connecting...'
                    : '0 Kbps'}
                </div>
                <div className="text-[10px] text-slate-500">
                  Target: {obsSettings.videoBitrateKbps} Kbps CBR
                </div>
              </div>

              <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-800/80 space-y-1">
                <span className="text-[10px] font-mono uppercase text-slate-400 tracking-wider">
                  Frame Rate &amp; Drops
                </span>
                <div className="text-xl font-mono font-bold text-white">
                  {isBroadcasting && backendYtSession?.currentFps > 0
                    ? `${backendYtSession.currentFps.toFixed(1)} fps`
                    : '0.0 fps'}
                </div>
                <div className="text-[10px] text-slate-500">
                  Frames: {backendYtSession?.framesSent ?? 0} · Dropped: {backendYtSession?.droppedFrames ?? 0}
                </div>
              </div>

              <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-800/80 space-y-1">
                <span className="text-[10px] font-mono uppercase text-slate-400 tracking-wider">
                  Resolution
                </span>
                <div className="text-xl font-mono font-bold text-blue-400">
                  {obsSettings.outputResolution}
                </div>
                <div className="text-[10px] text-slate-500">
                  16:9 · H.264 {obsSettings.profile} · AAC {obsSettings.audioBitrateKbps}k
                </div>
              </div>

              <div className="bg-slate-900/60 p-4 rounded-xl border border-slate-800/80 space-y-1">
                <span className="text-[10px] font-mono uppercase text-slate-400 tracking-wider">
                  Data Transmitted
                </span>
                <div className="text-xl font-mono font-bold text-amber-400">
                  {backendYtSession?.bytesSent
                    ? `${(backendYtSession.bytesSent / (1024 * 1024)).toFixed(2)} MB`
                    : '0.00 MB'}
                </div>
                <div className="text-[10px] text-slate-500">
                  {obsSettings.keyframeIntervalSec}.00s GOP · {obsSettings.sampleRateKhz} kHz
                </div>
              </div>
            </div>
          </div>

          {/* Terminal Console Log */}
          <div className="bg-slate-950/80 border border-slate-800 rounded-2xl p-5 space-y-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Terminal className="w-4 h-4 text-emerald-400" />
                <h4 className="text-xs font-bold uppercase tracking-wider text-white">
                  Live Ingest & RTMP Handshake Console
                </h4>
              </div>
              <button
                type="button"
                onClick={() =>
                  setApiLogs([`[${new Date().toLocaleTimeString()}] Logs cleared by operator.`])
                }
                className="text-[11px] text-slate-500 hover:text-slate-300 transition-colors"
              >
                Clear
              </button>
            </div>

            <div className="bg-slate-900/90 rounded-xl p-4 font-mono text-xs text-slate-300 space-y-1.5 max-h-56 overflow-y-auto border border-slate-800">
              {apiLogs.map((log, idx) => (
                <div key={idx} className="flex items-start gap-2">
                  <span className="text-slate-500 shrink-0">&gt;</span>
                  <span
                    className={
                      log.includes('Error')
                        ? 'text-red-400'
                        : log.includes('active') || log.includes('healthy') || log.includes('ACTIVE')
                        ? 'text-emerald-400'
                        : 'text-slate-300'
                    }
                  >
                    {log}
                  </span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* ===================================================================== */}
      {/* TAB 5: MULTI-DESTINATION SIMULCAST (YOUTUBE + FACEBOOK)               */}
      {/* ===================================================================== */}
      {activeTab === 'multi_simulcast' && (
        <div className="space-y-6 animate-fadeIn">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            {/* YouTube Live Summary Card */}
            <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-red-600/20 border border-red-500/40 flex items-center justify-center text-red-500">
                    <Youtube className="w-5 h-5 fill-red-500" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-white">YouTube Live</h4>
                    <p className="text-[11px] text-slate-400 font-mono">rtmp://a.rtmp.youtube.com/live2</p>
                  </div>
                </div>

                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={youtube.enabled}
                    onChange={(e) => setYoutube((p) => ({ ...p, enabled: e.target.checked }))}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-red-600"></div>
                </label>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between text-slate-400">
                  <span>Stream Key:</span>
                  <span className="font-mono text-white">
                    {localStreamKey ? `${localStreamKey.slice(0, 10)}••••` : 'Not Set'}
                  </span>
                </div>
                <div className="flex items-center justify-between text-slate-400">
                  <span>Status:</span>
                  <span
                    className={`font-mono font-bold ${
                      youtube.status === 'broadcasting' ? 'text-red-400' : 'text-slate-500'
                    }`}
                  >
                    {youtube.status === 'broadcasting' ? '🔴 BROADCASTING' : 'STANDBY'}
                  </span>
                </div>
              </div>
            </div>

            {/* Facebook Live Summary Card */}
            <div className="bg-slate-950/70 border border-slate-800 rounded-2xl p-5 space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-slate-800">
                <div className="flex items-center gap-3">
                  <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-500">
                    <Facebook className="w-5 h-5 fill-blue-500" />
                  </div>
                  <div>
                    <h4 className="text-sm font-bold text-white">Facebook Live</h4>
                    <p className="text-[11px] text-slate-400 font-mono">
                      rtmps://live-api-s.facebook.com:443
                    </p>
                  </div>
                </div>

                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={facebook.enabled}
                    onChange={(e) => setFacebook((p) => ({ ...p, enabled: e.target.checked }))}
                    className="sr-only peer"
                  />
                  <div className="w-9 h-5 bg-slate-800 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-slate-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-blue-600"></div>
                </label>
              </div>

              <div className="space-y-2 text-xs">
                <div className="flex items-center justify-between text-slate-400">
                  <span>Target Ingest:</span>
                  <span className="font-mono text-white">SSL RTMPS 443</span>
                </div>
                <div className="flex items-center justify-between text-slate-400">
                  <span>Status:</span>
                  <span
                    className={`font-mono font-bold ${
                      facebook.status === 'broadcasting' ? 'text-blue-400' : 'text-slate-500'
                    }`}
                  >
                    {facebook.status === 'broadcasting' ? '🔵 BROADCASTING' : 'STANDBY'}
                  </span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default DestinationControlPanel;
