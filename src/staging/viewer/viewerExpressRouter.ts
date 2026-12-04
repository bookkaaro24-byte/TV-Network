/**
 * APEX DIGITAL TV — PHASE 3.3.24
 * Unified Express Router for Staging Viewer Portal, IPTV Streams, Viewing Links,
 * Flash News Graphics & Advertising Automation (Mounted on server.ts Port 3000)
 *
 * Strictly enforces Channel 101 isolation and zero leakage of private keys/paths.
 */

import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { STAGING_CONFIG } from '../config.js';
import { ProtectedChannelMutationError, InvalidChannelIdError } from '../channels/channelIsolationManager.js';
import { DuplicateChannelError, ChannelNotFoundError } from '../channels/stagingChannelRegistry.js';
import { ConcurrencyLimitExceededError } from '../channels/channelNetworkOpsManager.js';
import { listChannelTemplates, getChannelTemplate } from '../channels/channelTemplates.js';
import { getSharedViewerPortalContext, ViewerPortalContext } from './viewerPortalContext.js';
import { ProtectedProductionAccessError } from './viewerAccessManager.js';

function resolveBaseUrl(req: express.Request): string {
  const host = req.get('host') || 'localhost:3000';
  const proto = req.protocol === 'https' || req.get('x-forwarded-proto') === 'https' ? 'https' : 'http';
  return `${proto}://${host}`;
}

export function createViewerAndStagingRouter(ctx: ViewerPortalContext = getSharedViewerPortalContext()): express.Router {
  const router = express.Router();

  // ===========================================================================
  // 1. PUBLIC VIEWER IPTV ENDPOINTS (/iptv/playlist.m3u, /iptv/channel/:slug.m3u8)
  // ===========================================================================

  router.get('/iptv/playlist.m3u', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : null;
    const baseUrl = resolveBaseUrl(req);
    const playlist = ctx.buildAuthorizedM3uPlaylist(baseUrl, token);

    if (token && playlist.rejectedToken) {
      return res.status(403).type('text/plain').send('Forbidden: Invalid, expired, or revoked IPTV access token.');
    }

    res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
    res.setHeader('Content-Disposition', 'inline; filename="apex_staging_iptv.m3u"');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Access-Control-Allow-Origin', '*');
    return res.status(200).send(playlist.content);
  });

  router.get('/iptv/channel/:channelSlug.m3u8', async (req, res) => {
    const { channelSlug } = req.params;
    const token = typeof req.query.token === 'string' ? req.query.token : null;

    if (ctx.accessManager.isProtectedChannel(channelSlug)) {
      return res.status(403).type('text/plain').send('Forbidden: Production Channel 101 is isolated.');
    }

    let cleanId = '';
    try {
      cleanId = ctx.isolationManager.sanitizeChannelId(channelSlug, true);
    } catch {
      return res.status(404).type('text/plain').send('Not Found: Invalid channel identifier.');
    }

    const ch = ctx.channelRegistry.getChannel(cleanId);
    if (!ch || ch.status === 'DEACTIVATED') {
      return res.status(404).type('text/plain').send('Not Found: Channel unavailable.');
    }

    const access = ctx.accessManager.authorizeChannelAccess(ch.id, ch.status, token);
    if (!access.authorized) {
      return res.status(access.statusCode).type('text/plain').send(access.reason || 'Access Denied');
    }

    if (ch.status !== 'ONLINE' && ch.status !== 'EMERGENCY_SLATE') {
      return res.status(503).type('text/plain').send(`Channel ${ch.channelNumber} (${ch.callSign}) is currently ${ch.status}.`);
    }

    try {
      const { playlistPath } = await ctx.hlsService.ensureChannelHlsReady(ch.id);
      const playlistText = ctx.hlsService.buildViewerMediaPlaylist(ch.id, playlistPath, token);

      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.status(200).send(playlistText);
    } catch (err: any) {
      return res.status(500).type('text/plain').send(`Stream initialization error: ${err?.message || 'unknown'}`);
    }
  });

  // Channel-scoped HLS segments & playlists: /hls/channels/:channelSlug/*
  router.get('/hls/channels/:channelSlug/*', async (req, res) => {
    const rawSlug = req.params.channelSlug;
    const subPath = String((req.params as any)[0] || '').trim();
    const token = typeof req.query.token === 'string' ? req.query.token : null;

    if (ctx.accessManager.isProtectedChannel(rawSlug)) {
      return res.status(403).type('text/plain').send('Forbidden: Channel 101 is isolated.');
    }

    if (!subPath || subPath.includes('..') || subPath.includes('%2e%2e') || subPath.startsWith('.') || subPath.includes('.tmp_')) {
      return res.status(403).type('text/plain').send('Forbidden: Path traversal or scratch buffer rejected.');
    }

    let cleanId = '';
    try {
      cleanId = ctx.isolationManager.sanitizeChannelId(rawSlug, true);
    } catch {
      return res.status(403).type('text/plain').send('Forbidden: Invalid channel identifier.');
    }

    const ch = ctx.channelRegistry.getChannel(cleanId);
    if (!ch || ch.status === 'DEACTIVATED') {
      return res.status(404).type('text/plain').send('Channel Not Found');
    }

    const access = ctx.accessManager.authorizeChannelAccess(ch.id, ch.status, token);
    if (!access.authorized) {
      return res.status(access.statusCode).type('text/plain').send(access.reason || 'Access Denied');
    }

    const hlsDir = ctx.hlsService.getChannelHlsDir(cleanId);
    const cleanedSub = subPath.replace(/^live\//, '');
    let targetFile = path.resolve(hlsDir, cleanedSub);

    if (!fs.existsSync(targetFile) && cleanId === 'channel-999') {
      targetFile = path.resolve(STAGING_CONFIG.mediaDir, cleanedSub);
    }

    const dirs = ctx.isolationManager.getChannelDirs(cleanId);
    if (
      !targetFile.startsWith(dirs.rootDir) &&
      !targetFile.startsWith(path.resolve(STAGING_CONFIG.mediaDir))
    ) {
      return res.status(403).type('text/plain').send('Forbidden: Directory escape detected.');
    }

    if (!fs.existsSync(targetFile)) {
      return res.status(404).type('text/plain').send(`Not Found: ${cleanedSub}`);
    }

    if (targetFile.endsWith('.m3u8')) {
      const playlistText = ctx.hlsService.buildViewerMediaPlaylist(cleanId, targetFile, token);
      res.setHeader('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
      res.setHeader('Access-Control-Allow-Origin', '*');
      return res.status(200).send(playlistText);
    }

    if (targetFile.endsWith('.ts')) {
      const stat = fs.statSync(targetFile);
      res.setHeader('Content-Type', 'video/mp2t');
      res.setHeader('Content-Length', stat.size);
      res.setHeader('Cache-Control', 'public, max-age=60');
      res.setHeader('Access-Control-Allow-Origin', '*');
      return fs.createReadStream(targetFile).pipe(res);
    }

    return res.status(403).type('text/plain').send('Forbidden: Unsupported media segment type.');
  });

  // ===========================================================================
  // 2. VIEWER PORTAL JSON APIs (/api/staging/viewer/*)
  // ===========================================================================

  router.get('/api/staging/viewer/channels', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : null;
    const category = typeof req.query.category === 'string' ? req.query.category : undefined;
    const search = typeof req.query.search === 'string' ? req.query.search : undefined;
    const channels = ctx.listAuthorizedViewerChannels({ token, category, search });
    res.json({ success: true, count: channels.length, channels });
  });

  router.get('/api/staging/viewer/channels/:channelSlug', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : null;
    const result = ctx.getViewerChannelDetail(req.params.channelSlug, token);
    if (!result.ok) {
      return res.status(result.statusCode).json({
        success: false,
        error: result.error,
        visibility: result.visibility,
        channelMeta: result.channelMeta,
      });
    }
    return res.json({
      success: true,
      channel: result.channel,
      adjacent: result.adjacent,
    });
  });

  router.get('/api/staging/viewer/channels/:channelSlug/overlay-state', (req, res) => {
    const token = typeof req.query.token === 'string' ? req.query.token : null;
    const state = ctx.getChannelOverlayAndAdState(req.params.channelSlug, token);
    if (!state.ok) {
      return res.status(state.statusCode).json({ success: false, error: state.error });
    }
    return res.json({ success: true, ...state });
  });

  router.post('/api/staging/viewer/ads/impression', (req, res) => {
    try {
      const { adId, channelSlug = 'channel-999', programmeId, completedSec, skipped } = req.body || {};
      if (!adId) {
        return res.status(400).json({ success: false, error: 'adId is required' });
      }
      const outcome = ctx.advertisingManager.recordVerifiedClientImpression({
        adId,
        channelId: channelSlug,
        programmeId,
        completedSec,
        skipped,
      });
      if (!outcome.recorded) {
        return res.status(400).json({ success: false, error: outcome.reason || 'Impression rejected' });
      }
      return res.json({ success: true, ...outcome });
    } catch (err: any) {
      const status = err.message?.includes('PRODUCTION ISOLATION') ? 403 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.get('/api/staging/viewer/epg', (req, res) => {
    const tz = typeof req.query.tz === 'string' ? req.query.tz : undefined;
    const date = typeof req.query.date === 'string' ? req.query.date : new Date().toISOString().split('T')[0];
    const token = typeof req.query.token === 'string' ? req.query.token : null;

    const viewerChannels = ctx.listAuthorizedViewerChannels({ token });
    const guides = viewerChannels.map((ch) => {
      const data = ctx.getViewerEpgForChannel(ch.slug, tz, date);
      return {
        channel: ch,
        epg: data,
      };
    });

    res.json({
      success: true,
      date,
      timezone: tz || 'UTC',
      channels: guides,
    });
  });

  router.get('/api/staging/viewer/epg/:channelSlug', (req, res) => {
    const { channelSlug } = req.params;
    const token = typeof req.query.token === 'string' ? req.query.token : null;
    const tz = typeof req.query.tz === 'string' ? req.query.tz : undefined;
    const date = typeof req.query.date === 'string' ? req.query.date : undefined;

    const detail = ctx.getViewerChannelDetail(channelSlug, token);
    if (!detail.ok) {
      return res.status(detail.statusCode).json({ success: false, error: detail.error });
    }

    const epgData = ctx.getViewerEpgForChannel(channelSlug, tz, date);
    if (!epgData) {
      return res.status(404).json({ success: false, error: 'EPG unavailable for this channel.' });
    }
    return res.json({ success: true, ...epgData });
  });

  router.post('/api/staging/viewer/analytics/event', (req, res) => {
    try {
      const { sessionId, channelId = 'channel-999', type, watchDeltaSec, errorCode } = req.body || {};
      const record = ctx.recordViewerAnalytics({
        sessionId,
        channelId,
        type,
        watchDeltaSec,
        errorCode,
      });
      return res.json({ success: true, event: record });
    } catch (err: any) {
      const status = err instanceof ProtectedProductionAccessError ? 403 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.get('/api/staging/viewer/analytics/summary', (_req, res) => {
    return res.json({ success: true, ...ctx.analyticsManager.getSummary() });
  });

  // ===========================================================================
  // 3. OPERATOR VIEWING LINK & VISIBILITY CONTROLS (/api/staging/links/*)
  // ===========================================================================

  router.get('/api/staging/links', (req, res) => {
    const channelId = typeof req.query.channelId === 'string' ? req.query.channelId : undefined;
    const tokens = ctx.accessManager.listTokens(channelId);
    const channels = ctx.channelRegistry
      .listChannels({ includeDeactivated: false })
      .filter((c) => !c.isProtectedProduction && !ctx.accessManager.isProtectedChannel(c.id))
      .map((c) => ({
        channelId: c.id,
        channelNumber: c.channelNumber,
        name: c.name,
        status: c.status,
        visibility: ctx.accessManager.getChannelVisibility(c.id),
      }));

    res.json({ success: true, tokens, channels });
  });

  router.post('/api/staging/links/generate', (req, res) => {
    try {
      const { linkType = 'DIRECT_CHANNEL', channelId = 'channel-999', requiresToken, ttlMinutes, label } = req.body || {};
      const result = ctx.generateOperatorViewingLink({
        linkType,
        channelId,
        baseUrl: resolveBaseUrl(req),
        requiresToken,
        ttlMinutes,
        label,
      });
      return res.status(201).json({ success: true, ...result });
    } catch (err: any) {
      const status = err instanceof ProtectedProductionAccessError ? 403 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/links/visibility', (req, res) => {
    try {
      const { channelId = 'channel-999', visibility } = req.body || {};
      const updated = ctx.accessManager.setChannelVisibility(channelId, visibility);
      return res.json({ success: true, channelId, visibility: updated });
    } catch (err: any) {
      const status = err instanceof ProtectedProductionAccessError ? 403 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/links/:tokenId/revoke', (req, res) => {
    const rec = ctx.accessManager.revokeToken(req.params.tokenId);
    if (!rec) {
      return res.status(404).json({ success: false, error: 'Viewing token not found' });
    }
    return res.json({ success: true, token: rec });
  });

  router.post('/api/staging/links/test', async (req, res) => {
    try {
      const { channelId = 'channel-999', token } = req.body || {};
      if (ctx.accessManager.isProtectedChannel(channelId)) {
        return res.status(403).json({ success: false, ready: false, error: 'Channel 101 is isolated production.' });
      }
      const detail = ctx.getViewerChannelDetail(channelId, token);
      if (!detail.ok) {
        if (token) ctx.accessManager.markLinkTested(token, false);
        return res.status(detail.statusCode).json({
          success: false,
          ready: false,
          statusCode: detail.statusCode,
          error: detail.error,
        });
      }

      const isStreamLive = detail.channel.status === 'ONLINE' || detail.channel.status === 'EMERGENCY_SLATE';
      let hlsReady = false;
      if (isStreamLive) {
        const { playlistPath } = await ctx.hlsService.ensureChannelHlsReady(channelId);
        hlsReady = Boolean(ctx.hlsService.hasValidPlaylistOnDisk(path.dirname(playlistPath)));
      }
      if (token) ctx.accessManager.markLinkTested(token, detail.ok);

      return res.json({
        success: true,
        ready: true,
        channelStatus: detail.channel.status,
        hlsReady,
        playbackUrl: detail.channel.playbackUrl,
        viewerUrl: `/watch/${channelId}${token ? `?token=${encodeURIComponent(token)}` : ''}`,
      });
    } catch (err: any) {
      return res.status(500).json({ success: false, ready: false, error: err.message });
    }
  });

  // ===========================================================================
  // 4. STAGING FLASH NEWS & ADVERTISING APIs (Phase 3.3.23 HTTP Wiring)
  // ===========================================================================

  router.get('/api/staging/news', (req, res) => {
    const channelId = typeof req.query.channelId === 'string' ? req.query.channelId : undefined;
    const items = ctx.flashNewsManager.listNewsItems(channelId ? { channelId } : undefined);
    const state = ctx.flashNewsManager.getActiveGraphicsState(channelId || 'channel-999');
    res.json({ success: true, items, activeState: state });
  });

  router.post('/api/staging/news', (req, res) => {
    try {
      const item = ctx.flashNewsManager.createNewsItem(req.body || {});
      return res.status(201).json({ success: true, item });
    } catch (err: any) {
      const status = err.message?.includes('PRODUCTION ISOLATION') ? 403 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/news/ticker/pause', (req, res) => {
    const paused = Boolean(req.body?.paused);
    const state = ctx.flashNewsManager.setTickerPaused(paused);
    return res.json({ success: true, isTickerPaused: state });
  });

  router.post('/api/staging/news/:id/pause', (req, res) => {
    try {
      const item = ctx.flashNewsManager.pauseNewsItem(req.params.id);
      return res.json({ success: true, item });
    } catch (err: any) {
      return res.status(404).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/news/:id/resume', (req, res) => {
    try {
      const item = ctx.flashNewsManager.resumeNewsItem(req.params.id);
      return res.json({ success: true, item });
    } catch (err: any) {
      return res.status(404).json({ success: false, error: err.message });
    }
  });

  router.delete('/api/staging/news/:id', (req, res) => {
    const removed = ctx.flashNewsManager.removeNewsItem(req.params.id);
    if (!removed) return res.status(404).json({ success: false, error: 'News item not found' });
    return res.json({ success: true, removedId: req.params.id });
  });

  router.get('/api/staging/ads/summary', (req, res) => {
    const channelId = typeof req.query.channelId === 'string' ? req.query.channelId : 'channel-999';
    return res.json({ success: true, summary: ctx.advertisingManager.getDashboardSummary(channelId) });
  });

  router.get('/api/staging/ads', (req, res) => {
    const channelId = typeof req.query.channelId === 'string' ? req.query.channelId : undefined;
    const ads = ctx.advertisingManager.listAds(channelId ? { channelId } : undefined);
    const slots = ctx.advertisingManager.listBreakSlots(channelId);
    return res.json({ success: true, ads, slots, playoutState: ctx.advertisingManager.getLivePlayoutState() });
  });

  router.post('/api/staging/ads', (req, res) => {
    try {
      const ad = ctx.advertisingManager.createAd(req.body || {});
      return res.status(201).json({ success: true, ad });
    } catch (err: any) {
      const status = err.message?.includes('PRODUCTION ISOLATION') ? 403 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/ads/:id/pause', (req, res) => {
    try {
      const ad = ctx.advertisingManager.pauseAd(req.params.id);
      return res.json({ success: true, ad });
    } catch (err: any) {
      return res.status(404).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/ads/:id/resume', (req, res) => {
    try {
      const ad = ctx.advertisingManager.resumeAd(req.params.id);
      return res.json({ success: true, ad });
    } catch (err: any) {
      return res.status(404).json({ success: false, error: err.message });
    }
  });

  router.delete('/api/staging/ads/:id', (req, res) => {
    const deleted = ctx.advertisingManager.deleteAd(req.params.id);
    if (!deleted) return res.status(404).json({ success: false, error: 'Ad not found' });
    return res.json({ success: true, deletedId: req.params.id });
  });

  router.post('/api/staging/ads/slots', (req, res) => {
    try {
      const slot = ctx.advertisingManager.createAdBreakSlot(req.body || {});
      return res.status(201).json({ success: true, slot });
    } catch (err: any) {
      const status = err.message?.includes('PRODUCTION ISOLATION') ? 403 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/ads/trigger-break', (req, res) => {
    try {
      const playoutState = ctx.advertisingManager.triggerLiveAdBreak(req.body || {});
      return res.json({ success: true, playoutState });
    } catch (err: any) {
      const status = err.message?.includes('PRODUCTION ISOLATION') ? 403 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/ads/trigger-nonlinear', (req, res) => {
    try {
      const playoutState = ctx.advertisingManager.triggerNonLinearAd(req.body || {});
      return res.json({ success: true, playoutState });
    } catch (err: any) {
      const status = err.message?.includes('PRODUCTION ISOLATION') ? 403 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/ads/dismiss', (req, res) => {
    const type = req.body?.type || 'all';
    const playoutState = ctx.advertisingManager.dismissActiveAd(type);
    return res.json({ success: true, playoutState });
  });

  // ===========================================================================
  // 5. UNIFIED STAGING NETWORK & EPG ENDPOINTS ON PORT 3000
  //    (Avoids dead 127.0.0.1:8089 browser requests on remote dev preview URLs)
  // ===========================================================================

  router.get('/api/staging/network/overview', (_req, res) => {
    const overview = ctx.channelRegistry.getNetworkOverviewMetrics(
      ctx.networkOpsManager.getMaxConcurrentWorkers()
    );
    res.json({ success: true, ...overview });
  });

  router.get('/api/staging/templates', (_req, res) => {
    const templates = listChannelTemplates();
    res.json({ success: true, count: templates.length, templates });
  });

  router.get('/api/staging/templates/:templateId', (req, res) => {
    const tmpl = getChannelTemplate(req.params.templateId);
    if (!tmpl) return res.status(404).json({ success: false, error: 'Template not found' });
    return res.json({ success: true, template: tmpl });
  });

  router.get('/api/staging/channels', (req, res) => {
    const channels = ctx.channelRegistry.listChannels({
      category: typeof req.query.category === 'string' ? req.query.category : undefined,
      status: typeof req.query.status === 'string' ? req.query.status : undefined,
      search: typeof req.query.search === 'string' ? req.query.search : undefined,
      includeDeactivated: req.query.includeDeactivated === 'true',
    });
    res.json({ success: true, count: channels.length, channels });
  });

  router.post('/api/staging/channels', (req, res) => {
    try {
      const created = ctx.channelRegistry.createChannel({
        ...req.body,
        channelNumber: Number(req.body?.channelNumber),
      });
      res.status(201).json({ success: true, channel: created });
    } catch (err: any) {
      const status =
        err instanceof ProtectedChannelMutationError ? 403 : err instanceof DuplicateChannelError ? 409 : 400;
      res.status(status).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/channels/from-template', (req, res) => {
    try {
      const created = ctx.channelRegistry.createFromTemplate(req.body?.templateId, {
        channelNumber: Number(req.body?.channelNumber),
        name: req.body?.name,
        callSign: req.body?.callSign,
        description: req.body?.description,
      });
      res.status(201).json({ success: true, channel: created });
    } catch (err: any) {
      const status =
        err instanceof ProtectedChannelMutationError ? 403 : err instanceof DuplicateChannelError ? 409 : 400;
      res.status(status).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/channels/:channelId/ops/:action', async (req, res) => {
    try {
      const cleanId = ctx.isolationManager.sanitizeChannelId(req.params.channelId);
      const cmd = await ctx.networkOpsManager.executeCommand(cleanId, req.params.action as any, req.body?.reason);
      return res.json({ success: true, command: cmd, channel: ctx.channelRegistry.getChannel(cleanId) });
    } catch (err: any) {
      const status =
        err instanceof ProtectedChannelMutationError ? 403 : err instanceof ConcurrencyLimitExceededError ? 429 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.post('/api/staging/channels/:channelId/deactivate', (req, res) => {
    try {
      const cleanId = ctx.isolationManager.sanitizeChannelId(req.params.channelId);
      const deactivated = ctx.channelRegistry.deactivateChannel(cleanId);
      return res.json({ success: true, channel: deactivated });
    } catch (err: any) {
      const status =
        err instanceof ProtectedChannelMutationError ? 403 : err instanceof ChannelNotFoundError ? 404 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.get('/api/staging/channels/:channelId', (req, res) => {
    try {
      const cleanId = ctx.isolationManager.sanitizeChannelId(req.params.channelId);
      const channel = ctx.channelRegistry.getChannel(cleanId);
      if (!channel) return res.status(404).json({ success: false, error: 'Channel not found' });
      return res.json({ success: true, channel });
    } catch (err: any) {
      return res.status(err instanceof InvalidChannelIdError ? 400 : 500).json({ success: false, error: err.message });
    }
  });

  router.get('/api/staging/channels/:channelId/events', (req, res) => {
    try {
      const cleanId = ctx.isolationManager.sanitizeChannelId(req.params.channelId);
      const events = ctx.multiChannelLogger.query({ channelId: cleanId, limit: 100 });
      return res.json({ success: true, count: events.length, events });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  });

  router.get('/api/staging/epg/guide', (req, res) => {
    const epg = ctx.getEpgStorageForChannel('channel-999');
    const view = (typeof req.query.view === 'string' ? req.query.view : 'daily') as any;
    const tz = typeof req.query.tz === 'string' ? req.query.tz : epg.getTimezone();
    const date = typeof req.query.date === 'string' ? req.query.date : new Date().toISOString().split('T')[0];

    let data: any;
    if (view === 'weekly') {
      data = epg.getWeeklyGuide(date, tz);
    } else if (view === 'timeline') {
      const startMs = req.query.start ? Number(req.query.start) : Date.now();
      const hours = req.query.hours ? Number(req.query.hours) : 6;
      data = epg.getTimelineGrid(startMs, hours, tz);
    } else {
      data = epg.getDailyGuide(date, tz);
    }
    const conflicts = epg.detectConflicts();
    res.json({ success: true, view, date, timezone: tz, data, conflicts: conflicts.conflicts, hasConflicts: conflicts.hasConflicts });
  });

  router.post('/api/staging/epg/programme', (req, res) => {
    try {
      const targetChannel = req.body?.channelId || 'channel-999';
      if (ctx.accessManager.isProtectedChannel(targetChannel)) {
        return res.status(403).json({ success: false, error: 'Protected Channel 101 cannot be modified.' });
      }
      const epg = ctx.getEpgStorageForChannel(targetChannel);
      const result = epg.addProgramme(req.body || {});
      if (!result.success) return res.status(400).json(result);
      return res.status(201).json(result);
    } catch (err: any) {
      const status = err instanceof ProtectedProductionAccessError ? 403 : 400;
      return res.status(status).json({ success: false, error: err.message });
    }
  });

  router.delete('/api/staging/epg/programme/:id', (req, res) => {
    try {
      const epg = ctx.getEpgStorageForChannel('channel-999');
      const deleted = epg.deleteProgramme(req.params.id);
      if (!deleted) return res.status(404).json({ success: false, error: 'Programme not found' });
      return res.json({ success: true, deletedId: req.params.id });
    } catch (err: any) {
      return res.status(400).json({ success: false, error: err.message });
    }
  });

  router.get('/api/staging/media/catalog', (_req, res) => {
    const items = ctx.mediaLibrary.listMediaItems();
    res.json({ success: true, count: items.length, items });
  });

  return router;
}
