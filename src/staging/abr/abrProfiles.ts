/**
 * APEX DIGITAL TV - PHASE 3.3.18
 * Adaptive Bitrate Streaming (ABR) Encoding Profiles & Master Playlist Specification
 * Target: Channel 999 - Apex Staging Pilot HD
 */

export interface AbrProfile {
  id: string;                 // '360p' | '480p' | '720p' | '1080p'
  name: string;               // 'Low (360p)' | 'Standard (480p)' | 'HD (720p)' | 'Full HD (1080p)'
  width: number;
  height: number;
  videoBitrateBps: number;    // e.g. 600_000
  audioBitrateBps: number;    // e.g. 64_000
  totalBandwidthBps: number;  // HLS BANDWIDTH attribute
  averageBandwidthBps: number;// HLS AVERAGE-BANDWIDTH attribute
  videoCodec: string;         // 'libx264'
  audioCodec: string;         // 'aac'
  hlsCodecs: string;          // 'avc1.42c01e,mp4a.40.2'
  profile: string;            // 'baseline' | 'main' | 'high'
  level: string;              // '3.0' | '3.1' | '4.1'
  fps: number;                // 30.00
  audioSampleRate: number;    // 48000
  audioChannels: number;      // 2
}

export const ABR_PROFILES: Record<string, AbrProfile> = {
  '360p': {
    id: '360p',
    name: 'Low (360p)',
    width: 640,
    height: 360,
    videoBitrateBps: 600_000,
    audioBitrateBps: 64_000,
    totalBandwidthBps: 720_000,
    averageBandwidthBps: 680_000,
    videoCodec: 'libx264',
    audioCodec: 'aac',
    hlsCodecs: 'avc1.42c01e,mp4a.40.2',
    profile: 'baseline',
    level: '3.0',
    fps: 30.0,
    audioSampleRate: 48000,
    audioChannels: 2,
  },
  '480p': {
    id: '480p',
    name: 'Standard (480p)',
    width: 854,
    height: 480,
    videoBitrateBps: 1_000_000,
    audioBitrateBps: 96_000,
    totalBandwidthBps: 1_200_000,
    averageBandwidthBps: 1_120_000,
    videoCodec: 'libx264',
    audioCodec: 'aac',
    hlsCodecs: 'avc1.4d401f,mp4a.40.2',
    profile: 'main',
    level: '3.1',
    fps: 30.0,
    audioSampleRate: 48000,
    audioChannels: 2,
  },
  '720p': {
    id: '720p',
    name: 'HD (720p)',
    width: 1280,
    height: 720,
    videoBitrateBps: 2_000_000,
    audioBitrateBps: 128_000,
    totalBandwidthBps: 2_350_000,
    averageBandwidthBps: 2_200_000,
    videoCodec: 'libx264',
    audioCodec: 'aac',
    hlsCodecs: 'avc1.64001f,mp4a.40.2',
    profile: 'high',
    level: '3.1',
    fps: 30.0,
    audioSampleRate: 48000,
    audioChannels: 2,
  },
  '1080p': {
    id: '1080p',
    name: 'Full HD (1080p)',
    width: 1920,
    height: 1080,
    videoBitrateBps: 3_500_000,
    audioBitrateBps: 128_000,
    totalBandwidthBps: 3_950_000,
    averageBandwidthBps: 3_750_000,
    videoCodec: 'libx264',
    audioCodec: 'aac',
    hlsCodecs: 'avc1.640029,mp4a.40.2',
    profile: 'high',
    level: '4.1',
    fps: 30.0,
    audioSampleRate: 48000,
    audioChannels: 2,
  },
};

export const ORDERED_ABR_VARIANT_IDS = ['360p', '480p', '720p', '1080p'] as const;
export type AbrVariantId = typeof ORDERED_ABR_VARIANT_IDS[number];
