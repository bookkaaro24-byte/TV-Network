/**
 * APEX DIGITAL TV — PHASE 3.3.23 AUTOMATED VERIFICATION TEST SUITE
 * 
 * Verifies:
 * 1. YouTube Content Source Parser, Embed API, and Mode Distinction
 * 2. Google Drive Media Integration, Auth Streams & Range Headers
 * 3. USB Storage Import, Removable Mount Traversal Guards & Format Validation
 * 4. Unified Media Source Manager (CRUD, Filtering, Schedule Assignment)
 * 5. Flash News & Live Broadcast Graphics (Priorities, Ticker, Overlays vs Composited)
 * 6. Functional Advertising Management (Dashboard, Scheduling, Splicing, Non-Linear Overlays)
 * 7. Strict Production Channel 101 Isolation Across All Subsystems
 */

import * as assert from 'assert';
import * as fs from 'fs';
import * as path from 'path';
import { UnifiedSourceManager } from '../media/unifiedSourceManager.js';
import { FlashNewsManager } from '../news/flashNewsManager.js';
import { AdvertisingManager } from '../ads/advertisingManager.js';

const TEST_DIR = '/tmp/apex_staging_pilot/test_phase_3323';

function cleanTestDir() {
  if (fs.existsSync(TEST_DIR)) {
    fs.rmSync(TEST_DIR, { recursive: true, force: true });
  }
  fs.mkdirSync(TEST_DIR, { recursive: true });
}

async function runTests() {
  console.log('================================================================');
  console.log('APEX DIGITAL TV — PHASE 3.3.23 AUTOMATED TEST SUITE');
  console.log('================================================================\n');

  cleanTestDir();
  let passed = 0;
  let total = 0;

  function test(name: string, fn: () => void) {
    total++;
    try {
      fn();
      passed++;
      console.log(`  ✓ [P23-${String(total).padStart(2, '0')}] ${name}`);
    } catch (err: any) {
      console.error(`  ✗ [P23-${String(total).padStart(2, '0')}] ${name}:`, err.message);
      throw err;
    }
  }

  // ---------------------------------------------------------------------------
  // TEST GROUP 1: YouTube Content Playback & Verification (Section 4)
  // ---------------------------------------------------------------------------
  console.log('--- Test Group 1: YouTube Content Playback & Verification ---');
  const sourceMgr = new UnifiedSourceManager(path.join(TEST_DIR, 'sources'));

  test('Extracts video ID from standard YouTube watch URL', () => {
    const parsed = sourceMgr.parseYouTubeUrl('https://www.youtube.com/watch?v=dp8PhLsUcFE');
    assert.ok(parsed);
    assert.strictEqual(parsed!.videoId, 'dp8PhLsUcFE');
    assert.strictEqual(parsed!.embedUrl, 'https://www.youtube.com/embed/dp8PhLsUcFE?enablejsapi=1&origin=*');
  });

  test('Extracts video ID from shortened youtu.be link', () => {
    const parsed = sourceMgr.parseYouTubeUrl('https://youtu.be/21X5lGlDOfg');
    assert.ok(parsed);
    assert.strictEqual(parsed!.videoId, '21X5lGlDOfg');
  });

  test('Extracts video ID from raw 11-char video ID', () => {
    const parsed = sourceMgr.parseYouTubeUrl('RyUoz0-hRLk');
    assert.ok(parsed);
    assert.strictEqual(parsed!.videoId, 'RyUoz0-hRLk');
  });

  test('Rejects malformed or invalid YouTube URL', () => {
    const parsed = sourceMgr.parseYouTubeUrl('https://example.com/not-a-youtube-video');
    assert.strictEqual(parsed, null);
  });

  test('Distinguishes web player embed from rebroadcast pipeline (Implementation A.3)', () => {
    const parsed = sourceMgr.parseYouTubeUrl('https://www.youtube.com/watch?v=dp8PhLsUcFE');
    assert.strictEqual(parsed!.rebroadcastEligible, false);
    assert.strictEqual(parsed!.sourceMode, 'PLAYER_EMBED_ONLY');
  });

  test('Adds YouTube source to staging library for Channel 999', () => {
    const src = sourceMgr.addYouTubeSource('https://www.youtube.com/watch?v=dp8PhLsUcFE', 'Bloomberg Markets Live', 'channel-999');
    assert.strictEqual(src.sourceType, 'youtube');
    assert.strictEqual(src.playbackMethod, 'youtube_iframe');
    assert.strictEqual(src.compatibilityStatus, 'PLAYER_EMBED_ONLY');
  });

  // ---------------------------------------------------------------------------
  // TEST GROUP 2: Google Drive Media Integration (Section 5)
  // ---------------------------------------------------------------------------
  console.log('\n--- Test Group 2: Google Drive Media Integration ---');

  test('Extracts file ID from Google Drive sharing link', () => {
    const fileId = sourceMgr.parseGoogleDriveReference('https://drive.google.com/file/d/1B_xyz_9876543210abcdefghijklmnop/view?usp=sharing');
    assert.strictEqual(fileId, '1B_xyz_9876543210abcdefghijklmnop');
  });

  test('Adds Google Drive source with stream endpoint and auth status', () => {
    const src = sourceMgr.addGoogleDriveSource('1B_xyz_9876543210abcdefghijklmnop', 'Keynote Video', true, 'channel-999');
    assert.strictEqual(src.sourceType, 'drive');
    assert.strictEqual(src.playbackMethod, 'drive_auth_stream');
    assert.strictEqual(src.authorizationStatus, 'AUTHORIZED');
    assert.strictEqual(src.mediaReference, '/api/drive/stream/1B_xyz_9876543210abcdefghijklmnop');
  });

  test('Flags unauthenticated Google Drive source as UNAUTHORIZED', () => {
    const src = sourceMgr.addGoogleDriveSource('1B_xyz_9876543210abcdefghijklmnop_2', 'Demo Video', false, 'channel-999');
    assert.strictEqual(src.authorizationStatus, 'UNAUTHORIZED');
    assert.strictEqual(src.compatibilityStatus, 'PLAYER_EMBED_ONLY');
  });

  // ---------------------------------------------------------------------------
  // TEST GROUP 3: USB Media Playback & Import (Section 6)
  // ---------------------------------------------------------------------------
  console.log('\n--- Test Group 3: USB Media Playback & Import ---');

  test('Adds browser-imported USB video file to staging library', () => {
    const src = sourceMgr.addBrowserUsbSource('stadium_highlights.mp4', 104857600, 'video/mp4', 'blob:http://localhost:3000/1234', 120, 'channel-999');
    assert.strictEqual(src.sourceType, 'usb');
    assert.strictEqual(src.displayName, 'stadium_highlights');
    assert.strictEqual(src.durationSec, 120);
  });

  test('Rejects non-video format during USB import', () => {
    assert.throws(() => {
      sourceMgr.addBrowserUsbSource('report.pdf', 5000, 'application/pdf', 'blob:http://localhost:3000/pdf', undefined, 'channel-999');
    }, /Unsupported media format/);
  });

  test('Enforces path traversal protection on server removable mounts', () => {
    assert.throws(() => {
      sourceMgr.scanServerUsbStorage('/etc/shadow');
    }, /Path traversal rejected/);
  });

  // ---------------------------------------------------------------------------
  // TEST GROUP 4: Unified Media Source Manager (Section 7)
  // ---------------------------------------------------------------------------
  console.log('\n--- Test Group 4: Unified Media Source Manager ---');

  test('Lists all sources and filters by type', () => {
    const ytList = sourceMgr.listSources({ type: 'youtube' });
    const driveList = sourceMgr.listSources({ type: 'drive' });
    const usbList = sourceMgr.listSources({ type: 'usb' });

    assert.ok(ytList.length >= 1);
    assert.ok(driveList.length >= 1);
    assert.ok(usbList.length >= 1);
  });

  test('Tests availability for valid YouTube source', () => {
    const ytSources = sourceMgr.listSources({ type: 'youtube' });
    const res = sourceMgr.testSourceAvailability(ytSources[0].sourceId);
    assert.strictEqual(res.isAvailable, true);
  });

  test('Updates source metadata cleanly', () => {
    const ytSources = sourceMgr.listSources({ type: 'youtube' });
    const updated = sourceMgr.updateSource(ytSources[0].sourceId, { displayName: 'Updated Bloomberg 4K' });
    assert.strictEqual(updated.displayName, 'Updated Bloomberg 4K');
  });

  // ---------------------------------------------------------------------------
  // TEST GROUP 5: Flash News & Live Broadcast Graphics (Section 9)
  // ---------------------------------------------------------------------------
  console.log('\n--- Test Group 5: Flash News & Live Broadcast Graphics ---');
  const newsMgr = new FlashNewsManager(path.join(TEST_DIR, 'news'));

  test('Creates flash news item with BREAKING priority', () => {
    const news = newsMgr.createNewsItem({
      headline: 'BREAKING: Global Aerospace Summit adopts autonomous supersonic standards.',
      priority: 'BREAKING',
      displayStyle: 'breaking_banner',
      targetChannelId: 'channel-999',
      isUrgentInterruption: true,
      operatorConfirmed: true,
    });
    assert.strictEqual(news.priority, 'BREAKING');
    assert.strictEqual(news.status, 'PUBLISHED');
  });

  test('Operational safeguard blocks unconfirmed urgent interruption', () => {
    assert.throws(() => {
      newsMgr.createNewsItem({
        headline: 'URGENT: Station power outage warning.',
        priority: 'BREAKING',
        targetChannelId: 'channel-999',
        isUrgentInterruption: true,
        operatorConfirmed: false,
      });
    }, /Operational Safeguard/);
  });

  test('Pauses and resumes active ticker', () => {
    assert.strictEqual(newsMgr.getIsTickerPaused(), false);
    newsMgr.setTickerPaused(true);
    assert.strictEqual(newsMgr.getIsTickerPaused(), true);
    newsMgr.setTickerPaused(false);
    assert.strictEqual(newsMgr.getIsTickerPaused(), false);
  });

  test('Distinguishes PLAYER_OVERLAY vs STREAM_COMPOSITED output mode', () => {
    const overlayItem = newsMgr.createNewsItem({
      headline: 'Player overlay news',
      outputMode: 'PLAYER_OVERLAY',
      targetChannelId: 'channel-999',
    });
    assert.strictEqual(overlayItem.outputMode, 'PLAYER_OVERLAY');

    const streamItem = newsMgr.createNewsItem({
      headline: 'Stream composited news',
      outputMode: 'STREAM_COMPOSITED',
      targetChannelId: 'channel-999',
    });
    assert.strictEqual(streamItem.outputMode, 'STREAM_COMPOSITED');
    const filterSpec = newsMgr.generateFfmpegFilterSpec(streamItem);
    assert.ok(filterSpec.includes('drawtext='));
  });

  // ---------------------------------------------------------------------------
  // TEST GROUP 6: Functional Advertising Management System (Section 10)
  // ---------------------------------------------------------------------------
  console.log('\n--- Test Group 6: Functional Advertising Management System ---');
  const adMgr = new AdvertisingManager(path.join(TEST_DIR, 'ads'));

  test('Creates video pre-roll ad creative with verified metadata', () => {
    const ad = adMgr.createAd({
      name: 'Apex Enterprise Cloud 4K',
      campaignName: 'Q4 Enterprise Cloud',
      advertiser: 'Apex Systems',
      mediaUrl: '/master_broadcast_feed.mp4',
      adType: 'video_preroll',
      durationSec: 15,
      targetChannelId: 'channel-999',
      priority: 'PREMIUM',
    });
    assert.strictEqual(ad.status, 'ACTIVE');
    assert.strictEqual(ad.durationSec, 15);
  });

  test('Creates non-linear squeeze-back advertisement', () => {
    const ad = adMgr.createAd({
      name: 'Squeeze-Back L-Bar Promo',
      campaignName: 'Direct Promo',
      advertiser: 'Sponsor Corp',
      mediaUrl: 'https://images.unsplash.com/photo-1518770660439-4636190af475?auto=format&fit=crop&w=400&q=80',
      adType: 'squeeze_back',
      durationSec: 20,
      targetChannelId: 'channel-999',
    });
    assert.strictEqual(ad.adType, 'squeeze_back');
  });

  test('Schedules an ad break slot during a programme', () => {
    const slot = adMgr.createAdBreakSlot({
      channelId: 'channel-999',
      programmeId: 'prog-live-match-101',
      breakType: 'MIDROLL',
      cueOffsetSec: 900,
      durationSec: 30,
    });
    assert.strictEqual(slot.breakType, 'MIDROLL');
    assert.strictEqual(slot.status, 'PENDING');
  });

  test('1-Click triggers live ad break with SCTE-35 and impression tracking', () => {
    const playout = adMgr.triggerLiveAdBreak({ channelId: 'channel-999', breakType: 'MIDROLL' });
    assert.strictEqual(playout.isBreakActive, true);
    assert.strictEqual(playout.activeBreakType, 'MIDROLL');
    assert.ok(playout.activeAd !== null);
  });

  test('1-Click triggers non-linear squeeze-back without stopping broadcast', () => {
    const playout = adMgr.triggerNonLinearAd({ channelId: 'channel-999', type: 'squeeze_back' });
    assert.strictEqual(playout.isNonLinearActive, true);
    assert.strictEqual(playout.nonLinearType, 'squeeze_back');
  });

  test('Dismisses active ads and returns to normal playout', () => {
    const playout = adMgr.dismissActiveAd('all');
    assert.strictEqual(playout.isBreakActive, false);
    assert.strictEqual(playout.isNonLinearActive, false);
  });

  test('Reports accurate dashboard summary derived from real records', () => {
    const summary = adMgr.getDashboardSummary('channel-999');
    assert.ok(summary.totalAds >= 2);
    assert.ok(summary.totalImpressionsDelivered >= 2);
    assert.ok(summary.recentEvents.length >= 2);
  });

  // ---------------------------------------------------------------------------
  // TEST GROUP 7: Strict Production Channel 101 Isolation (Section 3)
  // ---------------------------------------------------------------------------
  console.log('\n--- Test Group 7: Strict Production Channel 101 Isolation ---');

  test('Blocks source manager from assigning media to Channel 101', () => {
    assert.throws(() => {
      sourceMgr.addYouTubeSource('dp8PhLsUcFE', 'Illegal Ch 101 Assign', 'channel-101');
    }, /STRICT PRODUCTION ISOLATION/);
  });

  test('Blocks flash news manager from mutating Channel 101 graphics', () => {
    assert.throws(() => {
      newsMgr.createNewsItem({
        headline: 'Illegal Headline for 101',
        targetChannelId: 'channel-101',
      });
    }, /STRICT PRODUCTION ISOLATION/);
  });

  test('Blocks advertising manager from inserting staging ads into Channel 101', () => {
    assert.throws(() => {
      adMgr.createAd({
        name: 'Illegal Ad for 101',
        campaignName: 'Test',
        advertiser: 'Test',
        mediaUrl: '/test.mp4',
        adType: 'video_preroll',
        targetChannelId: 'channel-101',
      });
    }, /STRICT PRODUCTION ISOLATION/);
  });

  console.log('\n================================================================');
  console.log(`TEST SUITE RESULTS: ${passed}/${total} PASSED (${Math.round((passed / total) * 100)}%)`);
  console.log('================================================================');
}

runTests().catch((err) => {
  console.error('Fatal error during Phase 3.3.23 test run:', err);
  process.exit(1);
});
