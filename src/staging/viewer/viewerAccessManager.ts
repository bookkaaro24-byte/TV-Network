/**
 * APEX DIGITAL TV — PHASE 3.3.24
 * Server-Side Viewer Access Control, Channel Visibility & Token Link Manager
 *
 * Isolation & Security Guarantees:
 * - Strictly isolated to staging channels (Channel 101 production mutations/exposure prohibited)
 * - Server-enforced visibility checks (PUBLIC vs RESTRICTED)
 * - Revocable, expiring viewing tokens validated on HTTP API & IPTV playlist endpoints
 * - Never exposes Google Drive OAuth secrets, stream keys, or internal filesystem paths
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export type ChannelVisibility = 'PUBLIC' | 'RESTRICTED';

export type ViewingLinkType =
  | 'DIRECT_CHANNEL'
  | 'NETWORK'
  | 'TV_GUIDE'
  | 'M3U_PLAYLIST'
  | 'HLS_STREAM';

export interface ViewerTokenRecord {
  tokenId: string;
  token: string;
  channelId: string; // '*' for network-wide, or staging channel ID e.g. 'channel-999'
  linkType: ViewingLinkType;
  label: string;
  path: string;
  createdAt: number;
  expiresAt: number | null;
  revoked: boolean;
  revokedAt?: number;
  lastTestedAt?: number;
  lastTestOk?: boolean;
}

export interface AccessDecision {
  authorized: boolean;
  statusCode: 200 | 401 | 403 | 404;
  visibility: ChannelVisibility;
  reason?: string;
  tokenRecord?: ViewerTokenRecord;
}

interface PersistedAccessState {
  visibilityByChannel: Record<string, ChannelVisibility>;
  tokens: ViewerTokenRecord[];
}

export class ProtectedProductionAccessError extends Error {
  constructor(message = 'STRICT PRODUCTION ISOLATION: Channel 101 cannot be managed or shared through staging viewing links.') {
    super(message);
    this.name = 'ProtectedProductionAccessError';
  }
}

export class ViewerAccessManager {
  private storageFile: string;
  private visibilityByChannel: Map<string, ChannelVisibility> = new Map();
  private tokensById: Map<string, ViewerTokenRecord> = new Map();
  private tokensBySecret: Map<string, ViewerTokenRecord> = new Map();

  constructor(storageDir: string = '/tmp/apex_staging_pilot') {
    this.storageFile = path.join(storageDir, 'viewer_access.json');
    this.ensureLoaded();
  }

  public enforceStagingChannelOnly(channelId: string): void {
    const normalized = String(channelId || '').trim().toLowerCase();
    if (
      normalized === 'channel-101' ||
      normalized === '101' ||
      normalized === 'apex-101' ||
      normalized === 'ch-101'
    ) {
      throw new ProtectedProductionAccessError();
    }
  }

  public isProtectedChannel(channelId: string): boolean {
    const normalized = String(channelId || '').trim().toLowerCase();
    return (
      normalized === 'channel-101' ||
      normalized === '101' ||
      normalized === 'apex-101' ||
      normalized === 'ch-101'
    );
  }

  public getChannelVisibility(channelId: string): ChannelVisibility {
    return this.visibilityByChannel.get(channelId) || 'PUBLIC';
  }

  public setChannelVisibility(channelId: string, visibility: ChannelVisibility): ChannelVisibility {
    this.enforceStagingChannelOnly(channelId);
    if (visibility !== 'PUBLIC' && visibility !== 'RESTRICTED') {
      throw new Error(`Invalid channel visibility '${visibility}'. Allowed: PUBLIC, RESTRICTED`);
    }
    this.visibilityByChannel.set(channelId, visibility);
    this.saveToDisk();
    return visibility;
  }

  public generateViewingLink(options: {
    linkType: ViewingLinkType;
    channelId?: string;
    baseUrl?: string;
    requiresToken?: boolean;
    ttlMinutes?: number | null;
    label?: string;
  }): { url: string; path: string; tokenRecord: ViewerTokenRecord | null; visibility: ChannelVisibility } {
    const channelId = options.channelId || 'channel-999';
    if (channelId !== '*') {
      this.enforceStagingChannelOnly(channelId);
    }

    const visibility = channelId === '*' ? 'PUBLIC' : this.getChannelVisibility(channelId);
    const shouldCreateToken = Boolean(options.requiresToken) || visibility === 'RESTRICTED' || Boolean(options.ttlMinutes);

    let relativePath = '/watch';
    switch (options.linkType) {
      case 'DIRECT_CHANNEL':
        relativePath = `/watch/${encodeURIComponent(channelId === '*' ? 'channel-999' : channelId)}`;
        break;
      case 'NETWORK':
        relativePath = '/watch';
        break;
      case 'TV_GUIDE':
        relativePath = channelId !== '*' ? `/guide/${encodeURIComponent(channelId)}` : '/guide';
        break;
      case 'M3U_PLAYLIST':
        relativePath = '/iptv/playlist.m3u';
        break;
      case 'HLS_STREAM':
        relativePath = `/iptv/channel/${encodeURIComponent(channelId === '*' ? 'channel-999' : channelId)}.m3u8`;
        break;
    }

    let tokenRecord: ViewerTokenRecord | null = null;
    if (shouldCreateToken) {
      const now = Date.now();
      const tokenId = `lnk-${now}-${crypto.randomBytes(3).toString('hex')}`;
      const token = `tok_${crypto.randomBytes(16).toString('hex')}`;
      const expiresAt =
        options.ttlMinutes && options.ttlMinutes > 0
          ? now + options.ttlMinutes * 60 * 1000
          : null;

      const finalPath = `${relativePath}?token=${encodeURIComponent(token)}`;
      tokenRecord = {
        tokenId,
        token,
        channelId,
        linkType: options.linkType,
        label: options.label?.trim() || `${options.linkType.replace('_', ' ')} (${channelId})`,
        path: finalPath,
        createdAt: now,
        expiresAt,
        revoked: false,
      };
      this.tokensById.set(tokenId, tokenRecord);
      this.tokensBySecret.set(token, tokenRecord);
      this.saveToDisk();
      relativePath = finalPath;
    }

    const cleanBase = (options.baseUrl || '').replace(/\/+$/, '');
    const fullUrl = cleanBase ? `${cleanBase}${relativePath}` : relativePath;

    return {
      url: fullUrl,
      path: relativePath,
      tokenRecord,
      visibility,
    };
  }

  public validateToken(token: string | undefined | null, targetChannelId?: string): {
    valid: boolean;
    statusCode: 200 | 401 | 403;
    reason?: string;
    record?: ViewerTokenRecord;
  } {
    if (!token || !String(token).trim()) {
      return { valid: false, statusCode: 401, reason: 'Access token required for restricted broadcast' };
    }
    const cleanToken = String(token).trim();
    const record = this.tokensBySecret.get(cleanToken);
    if (!record) {
      return { valid: false, statusCode: 403, reason: 'Invalid or unrecognized viewing token' };
    }
    if (record.revoked) {
      return { valid: false, statusCode: 403, reason: 'Viewing link has been revoked by operator' };
    }
    if (record.expiresAt !== null && Date.now() > record.expiresAt) {
      return { valid: false, statusCode: 403, reason: 'Viewing link has expired' };
    }
    if (targetChannelId && record.channelId !== '*' && record.channelId !== targetChannelId) {
      return { valid: false, statusCode: 403, reason: `Viewing token is not authorized for ${targetChannelId}` };
    }
    return { valid: true, statusCode: 200, record };
  }

  public authorizeChannelAccess(
    channelId: string,
    channelStatus: string | undefined,
    token?: string | null
  ): AccessDecision {
    if (this.isProtectedChannel(channelId)) {
      return {
        authorized: false,
        statusCode: 403,
        visibility: 'RESTRICTED',
        reason: 'Channel 101 production stream is isolated from the staging viewer portal.',
      };
    }

    if (!channelStatus || channelStatus === 'DEACTIVATED') {
      return {
        authorized: false,
        statusCode: 404,
        visibility: this.getChannelVisibility(channelId),
        reason: 'Channel does not exist or has been deactivated.',
      };
    }

    const visibility = this.getChannelVisibility(channelId);
    if (visibility === 'PUBLIC') {
      // If a token was explicitly provided on a public channel, still validate it wasn't revoked
      if (token && String(token).trim()) {
        const tokenCheck = this.validateToken(token, channelId);
        if (!tokenCheck.valid) {
          return {
            authorized: false,
            statusCode: tokenCheck.statusCode,
            visibility,
            reason: tokenCheck.reason,
          };
        }
        return { authorized: true, statusCode: 200, visibility, tokenRecord: tokenCheck.record };
      }
      return { authorized: true, statusCode: 200, visibility };
    }

    // RESTRICTED channel requires valid non-revoked, non-expired token
    const tokenCheck = this.validateToken(token, channelId);
    if (!tokenCheck.valid) {
      return {
        authorized: false,
        statusCode: tokenCheck.statusCode,
        visibility,
        reason: tokenCheck.reason,
      };
    }

    return {
      authorized: true,
      statusCode: 200,
      visibility,
      tokenRecord: tokenCheck.record,
    };
  }

  public revokeToken(tokenIdOrSecret: string): ViewerTokenRecord | null {
    const rec = this.tokensById.get(tokenIdOrSecret) || this.tokensBySecret.get(tokenIdOrSecret) || null;
    if (!rec) return null;
    rec.revoked = true;
    rec.revokedAt = Date.now();
    this.saveToDisk();
    return rec;
  }

  public markLinkTested(tokenIdOrSecret: string, ok: boolean): void {
    const rec = this.tokensById.get(tokenIdOrSecret) || this.tokensBySecret.get(tokenIdOrSecret);
    if (rec) {
      rec.lastTestedAt = Date.now();
      rec.lastTestOk = ok;
      this.saveToDisk();
    }
  }

  public listTokens(channelId?: string): Array<Omit<ViewerTokenRecord, 'token'> & { tokenPreview: string; token: string }> {
    let list = Array.from(this.tokensById.values());
    if (channelId) {
      list = list.filter((t) => t.channelId === channelId || t.channelId === '*');
    }
    return list
      .sort((a, b) => b.createdAt - a.createdAt)
      .map((t) => ({
        ...t,
        tokenPreview: `${t.token.slice(0, 8)}...${t.token.slice(-4)}`,
      }));
  }

  private ensureLoaded(): void {
    try {
      const dir = path.dirname(this.storageFile);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (fs.existsSync(this.storageFile)) {
        const raw = JSON.parse(fs.readFileSync(this.storageFile, 'utf8')) as PersistedAccessState;
        if (raw.visibilityByChannel) {
          for (const [k, v] of Object.entries(raw.visibilityByChannel)) {
            this.visibilityByChannel.set(k, v);
          }
        }
        if (Array.isArray(raw.tokens)) {
          for (const rec of raw.tokens) {
            this.tokensById.set(rec.tokenId, rec);
            this.tokensBySecret.set(rec.token, rec);
          }
        }
      }
    } catch {
      // Start fresh safely
    }
  }

  private saveToDisk(): void {
    try {
      const dir = path.dirname(this.storageFile);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      const payload: PersistedAccessState = {
        visibilityByChannel: Object.fromEntries(this.visibilityByChannel.entries()),
        tokens: Array.from(this.tokensById.values()),
      };
      const tmp = `${this.storageFile}.tmp_${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify(payload, null, 2), 'utf8');
      fs.renameSync(tmp, this.storageFile);
    } catch {
      // Non-fatal fallback
    }
  }
}
