/**
 * APEX DIGITAL TV - PHASE 3.3.8
 * Channel 999 Isolated Staging Pilot Configuration
 * 
 * Strict Isolation Boundaries:
 * - Channel: 999 (Apex Staging / Experimental HD)
 * - Bind Host: 127.0.0.1 (Localhost Only)
 * - Port: 8089
 * - Media Directory: /tmp/apex_staging_pilot/hls/live/
 * - Production Channel 101 on Port 3000 remains 100% UNTOUCHED
 */

import path from 'path';

export const STAGING_CONFIG = {
  // Channel Identification
  channelId: 'apex-999',
  channelNumber: 999,
  channelName: 'Apex Staging Pilot HD',

  // Network & Server Boundaries
  bindHost: '127.0.0.1',
  port: 8089,

  // Storage & Filesystem Paths
  mediaDir: '/tmp/apex_staging_pilot/hls/live',
  
  // Playout & HLS Parameters (Model C1 Specification)
  segmentDurationSec: 2.0,
  videoFramesPerSegment: 60, // 30.00 fps progressive * 2.0s
  videoFps: 30.00,
  timebaseTicksPerSec: 90000,
  segmentDurationTicks: 180000, // 2.0s * 90000
  
  // HLS Manifest Rules (RFC 8216)
  slidingWindowSegments: 9,      // 18.0s visible in playlist.m3u8
  diskRetentionSegments: 30,     // 60.0s retained on disk before purge
  targetDurationSec: 2,          // #EXT-X-TARGETDURATION:2

  // Audio Specifications (AAC-LC at 48.0 kHz)
  audioSampleRate: 48000,
  samplesPerPacket: 1024,
  audioPacketCadence: [94, 94, 94, 93], // 4-segment cycle = 375 packets = 384,000 samples = 8.000s exact

  // MPEG-2 Transport Stream (MPEG-TS) Specifications (ISO/IEC 13818-1)
  pids: {
    video: 256,     // 0x0100
    audio: 257,     // 0x0101
    pmt: 4096,      // 0x1000
    pcr: 256,       // Video PID carries PCR
  },
  pcrPeriodMs: 20,
  patPeriodSec: 0.1, // Transmit PAT/PMT every 100ms

  // Video Codec Profile (Broadcast Contract)
  video: {
    codec: 'libx264',
    profile: 'high',
    level: '4.1',
    preset: 'ultrafast',
    tune: 'zerolatency',
    width: 1920,
    height: 1080,
    bitrateKbps: 2500,
  },

  // Audio Codec Profile
  audio: {
    codec: 'aac',
    bitrateKbps: 128,
    channels: 2,
    testToneFrequencyHz: 1000,
    testToneDbfs: -20, // ATSC A/85 / EBU R128 reference tone
  },

  // Safety & Durability
  atomicWritePrefix: '.tmp_',
  gracefulShutdownTimeoutMs: 5000,
} as const;
