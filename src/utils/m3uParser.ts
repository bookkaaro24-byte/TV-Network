/**
 * M3U / M3U8 IPTV Playlist & HLS Stream Parser
 *
 * Supports:
 * 1. Standard `#EXTM3U` / `#EXTINF` IPTV channel playlists (`.m3u` / `.m3u8` files or pasted text),
 *    including quoted attributes (`tvg-id`, `tvg-name`, `tvg-logo`, `group-title`, `tvg-chno`),
 *    `#EXTVLCOPT`, `#EXTGRP`, and channel titles containing commas inside attributes.
 * 2. Direct single HLS stream URLs (`.m3u8` or HTTP/HTTPS stream URLs).
 */

export interface ParsedM3uChannel {
  id: string;
  name: string;
  streamUrl: string;
  category: string;
  logoUrl?: string;
  channelNumber?: number;
  tvgId?: string;
  resolution?: string;
  isPlaylistError?: boolean;
}

export interface M3uParseResult {
  kind: 'iptv_playlist' | 'hls_media_manifest' | 'single_url' | 'empty';
  channels: ParsedM3uChannel[];
  warnings: string[];
}

function extractExtinfAttribute(extinfLine: string, attrName: string): string | undefined {
  const regex = new RegExp(`${attrName}\\s*=\\s*"([^"]*)"`, 'i');
  const match = extinfLine.match(regex);
  if (match && match[1]?.trim()) return match[1].trim();
  const singleQuoteRegex = new RegExp(`${attrName}\\s*=\\s*'([^']*)'`, 'i');
  const sqMatch = extinfLine.match(singleQuoteRegex);
  if (sqMatch && sqMatch[1]?.trim()) return sqMatch[1].trim();
  return undefined;
}

/**
 * Extract channel title after the attribute block on `#EXTINF:...` lines,
 * safely ignoring commas inside quoted attribute values.
 */
function extractExtinfTitle(extinfLine: string): string {
  let inQuotes = false;
  let quoteChar = '';
  let lastCommaOutsideQuotes = -1;

  for (let i = 0; i < extinfLine.length; i += 1) {
    const ch = extinfLine[i];
    if ((ch === '"' || ch === "'") && extinfLine[i - 1] !== '\\') {
      if (!inQuotes) {
        inQuotes = true;
        quoteChar = ch;
      } else if (quoteChar === ch) {
        inQuotes = false;
        quoteChar = '';
      }
    } else if (ch === ',' && !inQuotes) {
      lastCommaOutsideQuotes = i;
    }
  }

  if (lastCommaOutsideQuotes >= 0) {
    return extinfLine.slice(lastCommaOutsideQuotes + 1).trim();
  }
  const fallbackComma = extinfLine.lastIndexOf(',');
  return fallbackComma >= 0 ? extinfLine.slice(fallbackComma + 1).trim() : '';
}

function deriveNameFromUrl(url: string, index: number): string {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const tail = [...parts].reverse().find((p) => p && !/^index\.m3u8?$/i.test(p) && !/^playlist\.m3u8?$/i.test(p) && !/^master\.m3u8?$/i.test(p));
    if (tail) {
      return decodeURIComponent(tail.replace(/\.(m3u8?|mp4|ts)$/i, '').replace(/[_-]+/g, ' ')).trim() || `Manual HLS ${index + 1}`;
    }
    return `${u.hostname.replace(/^www\./, '')} Live`;
  } catch {
    return `Custom Channel ${index + 1}`;
  }
}

export function isValidStreamInputUrl(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('/')) return true;
  try {
    const u = new URL(trimmed);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
}

export function parseM3uOrHlsInput(rawText: string, sourceFileName?: string): M3uParseResult {
  const text = (rawText || '').replace(/^\uFEFF/, '').trim();
  const warnings: string[] = [];

  if (!text) {
    return { kind: 'empty', channels: [], warnings: [] };
  }

  // Case 1: Single HTTP/HTTPS URL pasted directly
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
  if (lines.length === 1 && !lines[0].startsWith('#') && isValidStreamInputUrl(lines[0])) {
    const url = lines[0];
    const cleanFileBase = sourceFileName
      ? sourceFileName.replace(/\.(m3u8?|txt)$/i, '').replace(/[_-]+/g, ' ').trim()
      : '';
    return {
      kind: 'single_url',
      channels: [
        {
          id: `manual-hls-0`,
          name: cleanFileBase || deriveNameFromUrl(url, 0),
          streamUrl: url,
          category: 'Custom HLS',
          resolution: 'Auto HD',
        },
      ],
      warnings,
    };
  }

  // Detect whether this `.m3u8` file is actually a low-level HLS media/variant playlist
  // containing `.ts` chunks or `#EXT-X-TARGETDURATION` rather than an IPTV channel list.
  const isMediaPlaylist =
    text.includes('#EXT-X-TARGETDURATION') ||
    text.includes('#EXT-X-MEDIA-SEQUENCE') ||
    text.includes('#EXTINF:') && lines.some((l) => /\.(ts|m4s|aac)(\?|$)/i.test(l));

  if (isMediaPlaylist && !text.includes('tvg-') && !text.includes('group-title')) {
    warnings.push(
      'Uploaded file appears to be an HLS segment/media playlist (.ts chunks) rather than an IPTV channel list. Paste the live https://.../playlist.m3u8 URL directly for continuous live playback.'
    );
    return { kind: 'hls_media_manifest', channels: [], warnings };
  }

  // Case 2: Standard IPTV M3U/M3U8 playlist (#EXTM3U + #EXTINF + stream URLs)
  const channels: ParsedM3uChannel[] = [];
  const seenUrls = new Set<string>();

  let pendingMeta: {
    name?: string;
    logoUrl?: string;
    category?: string;
    tvgId?: string;
    channelNumber?: number;
  } | null = null;
  let pendingGroup: string | undefined;

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (line.startsWith('#EXTINF:')) {
      const tvgName = extractExtinfAttribute(line, 'tvg-name');
      const tvgLogo = extractExtinfAttribute(line, 'tvg-logo');
      const groupTitle = extractExtinfAttribute(line, 'group-title');
      const tvgId = extractExtinfAttribute(line, 'tvg-id');
      const chnoRaw = extractExtinfAttribute(line, 'tvg-chno') || extractExtinfAttribute(line, 'channel-number');
      const title = extractExtinfTitle(line);
      const parsedNum = chnoRaw ? Number(chnoRaw) : NaN;

      pendingMeta = {
        name: title || tvgName || undefined,
        logoUrl: tvgLogo && /^https?:\/\//i.test(tvgLogo) ? tvgLogo : undefined,
        category: groupTitle || pendingGroup || 'Custom HLS',
        tvgId,
        channelNumber: Number.isFinite(parsedNum) && parsedNum > 0 ? Math.floor(parsedNum) : undefined,
      };
      continue;
    }

    if (line.startsWith('#EXTGRP:')) {
      const grp = line.slice('#EXTGRP:'.length).trim();
      if (grp) {
        pendingGroup = grp;
        if (pendingMeta && (!pendingMeta.category || pendingMeta.category === 'Custom HLS')) {
          pendingMeta.category = grp;
        }
      }
      continue;
    }

    if (line.startsWith('#')) {
      // Skip #EXTM3U, #EXTVLCOPT, #KODIPROP, #EXT-X-STREAM-INF, comments
      continue;
    }

    // Stream URL line
    if (!isValidStreamInputUrl(line)) {
      pendingMeta = null;
      continue;
    }

    if (seenUrls.has(line)) {
      pendingMeta = null;
      continue;
    }
    seenUrls.add(line);

    const idx = channels.length;
    const resolvedName = (pendingMeta?.name || deriveNameFromUrl(line, idx)).trim();
    channels.push({
      id: `m3u-ch-${idx}`,
      name: resolvedName,
      streamUrl: line,
      category: (pendingMeta?.category || pendingGroup || 'Custom HLS').split(';')[0].trim() || 'Custom HLS',
      logoUrl: pendingMeta?.logoUrl,
      channelNumber: pendingMeta?.channelNumber,
      tvgId: pendingMeta?.tvgId,
      resolution: 'Auto HD',
    });
    pendingMeta = null;
  }

  return {
    kind: channels.length > 0 ? 'iptv_playlist' : 'empty',
    channels,
    warnings,
  };
}
