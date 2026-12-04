/**
 * ChannelOnAirOverlays - Authentic TV Network On-Screen Graphics & Station Bug Layer
 *
 * Renders directly inside the live channel video frame:
 * 1. TV Channel Logo ("DOG / Bug") with optional uploaded logo image, callsign, live clock, and rating badge
 * 2. Auto Ad Engine pre-break countdown cue ("COMMERCIAL BREAK IN 5s")
 * 3. Manual / Engine On-Air Overlays:
 *    - Lower-Third Chyron Bar (Broadcast News / Sponsor two-tier bar)
 *    - Corner Sponsor / Promo Card (with optional image/video media, promo code & CTA)
 *    - Top Alert / Coming Up Next Ribbon
 *    - Squeeze-Back L-Bar Sponsor Frame (video smoothly scales 80% in parent container)
 *    - Center Promo Card / Custom Image or Video Slate / Breaking News Slate
 */

import React, { useEffect, useState } from 'react';
import { ChannelLogoConfig, OnAirGraphicOverlay } from '../types/broadcast';
import { ExternalLink, Radio, Tv, X } from 'lucide-react';

interface ChannelOnAirOverlaysProps {
  channelLogo: ChannelLogoConfig;
  channelNumber?: number;
  callSign?: string;
  onAirGraphic: OnAirGraphicOverlay | null;
  adEngineCountdownSeconds?: number | null;
  onDismissGraphic?: () => void;
  /** Compact preview mode for small studio preview monitor */
  isMiniPreview?: boolean;
  /** Shift top bug slightly down when operator HUD pills are visible */
  hasTopOperatorHud?: boolean;
}

const ACCENT_MAP: Record<
  OnAirGraphicOverlay['accentColor'],
  { bar: string; badge: string; border: string; glow: string; text: string }
> = {
  amber: {
    bar: 'bg-amber-500 text-slate-950',
    badge: 'bg-amber-500 text-slate-950',
    border: 'border-amber-500/70',
    glow: 'shadow-amber-950/50',
    text: 'text-amber-300',
  },
  red: {
    bar: 'bg-red-600 text-white',
    badge: 'bg-red-600 text-white',
    border: 'border-red-500/80',
    glow: 'shadow-red-950/60',
    text: 'text-red-300',
  },
  blue: {
    bar: 'bg-blue-600 text-white',
    badge: 'bg-blue-600 text-white',
    border: 'border-blue-500/70',
    glow: 'shadow-blue-950/60',
    text: 'text-blue-300',
  },
  emerald: {
    bar: 'bg-emerald-600 text-white',
    badge: 'bg-emerald-600 text-white',
    border: 'border-emerald-500/70',
    glow: 'shadow-emerald-950/60',
    text: 'text-emerald-300',
  },
  slate: {
    bar: 'bg-slate-200 text-slate-950',
    badge: 'bg-slate-200 text-slate-950',
    border: 'border-slate-500/70',
    glow: 'shadow-slate-950/60',
    text: 'text-slate-300',
  },
};

export const ChannelOnAirOverlays: React.FC<ChannelOnAirOverlaysProps> = ({
  channelLogo,
  channelNumber = 101,
  callSign,
  onAirGraphic,
  adEngineCountdownSeconds = null,
  onDismissGraphic,
  isMiniPreview = false,
  hasTopOperatorHud = false,
}) => {
  // Explicit static Tailwind classes so Tailwind JIT generates all corner offsets reliably
  const getBugPositionClass = () => {
    if (isMiniPreview) {
      switch (channelLogo.position) {
        case 'top-right':
          return 'top-2 right-2.5';
        case 'bottom-left':
          return 'bottom-7 left-2.5';
        case 'bottom-right':
          return 'bottom-7 right-2.5';
        case 'top-left':
        default:
          return 'top-2 left-2.5';
      }
    }

    const shiftTop = hasTopOperatorHud;
    switch (channelLogo.position) {
      case 'top-right':
        return shiftTop ? 'top-16 right-5' : 'top-4 right-5';
      case 'bottom-left':
        return 'bottom-14 left-5';
      case 'bottom-right':
        return 'bottom-14 right-5';
      case 'top-left':
      default:
        return shiftTop ? 'top-16 left-5' : 'top-4 left-5';
    }
  };

  const getBugStyleClass = () => {
    switch (channelLogo.style) {
      case 'solid_network':
        return 'bg-slate-950/95 border border-slate-700 text-white shadow-xl';
      case 'broadcast_gold':
        return 'bg-gradient-to-r from-amber-950/95 via-slate-950/95 to-slate-900/95 border border-amber-500/60 text-amber-50 shadow-xl';
      case 'minimal_mono':
        return 'bg-black/40 border border-white/15 text-white/95 backdrop-blur-sm';
      case 'glass_bug':
      default:
        return 'bg-slate-950/70 backdrop-blur-md border border-white/20 text-white shadow-2xl';
    }
  };

  const getBugOriginClass = () => {
    switch (channelLogo.position) {
      case 'top-right':
        return 'origin-top-right';
      case 'bottom-left':
        return 'origin-bottom-left';
      case 'bottom-right':
        return 'origin-bottom-right';
      case 'top-left':
      default:
        return 'origin-top-left';
    }
  };

  const [logoImgFailed, setLogoImgFailed] = useState<boolean>(false);

  useEffect(() => {
    setLogoImgFailed(false);
  }, [channelLogo.logoImageUrl]);

  const getBugScaleClass = () => {
    const origin = getBugOriginClass();
    if (isMiniPreview) return `scale-[0.80] ${origin}`;
    switch (channelLogo.size) {
      case 'compact':
        return `scale-90 ${origin}`;
      case 'large':
        return `scale-100 ${origin}`;
      case 'standard':
      default:
        return `scale-95 ${origin}`;
    }
  };

  const accent = onAirGraphic ? ACCENT_MAP[onAirGraphic.accentColor || 'amber'] : ACCENT_MAP.amber;
  const showImageLogo = Boolean(channelLogo.logoImageUrl && !logoImgFailed);

  return (
    <div className="absolute inset-0 pointer-events-none z-30 overflow-hidden select-none">
      {/* ================================================================ */}
      {/* 1. TV CHANNEL LOGO ("DOG / BUG") — SIMPLE LOGO ONLY              */}
      {/* ================================================================ */}
      {channelLogo.enabled && (
        <div
          className={`absolute ${getBugPositionClass()} ${getBugScaleClass()} transition-all duration-300 z-30`}
          style={{ opacity: Math.min(1, Math.max(0.25, channelLogo.opacity)) }}
        >
          <div className={`flex items-center gap-1.5 rounded-lg px-2 py-1 ${getBugStyleClass()}`}>
            {showImageLogo ? (
              <img
                src={channelLogo.logoImageUrl}
                alt={channelLogo.logoText || callSign || 'Channel Logo'}
                referrerPolicy="no-referrer"
                onError={() => setLogoImgFailed(true)}
                className={`${
                  isMiniPreview ? 'h-5 max-w-[58px]' : 'h-6 sm:h-7 max-w-[74px] sm:max-w-[92px]'
                } w-auto object-contain rounded`}
              />
            ) : (
              <div className="flex items-center gap-1.5">
                <div className="w-5 h-5 rounded bg-gradient-to-br from-red-500 to-red-700 flex items-center justify-center border border-red-400/40 shrink-0">
                  <Tv className="w-3 h-3 text-white" />
                </div>
                <span className="font-extrabold tracking-wide text-xs text-white whitespace-nowrap">
                  {channelLogo.logoText || callSign || `CH ${channelNumber}`}
                </span>
              </div>
            )}

            {channelLogo.showRatingBadge && channelLogo.ratingText && (
              <span className="px-1 py-0.5 rounded border border-white/30 text-[9px] font-mono font-bold text-white/90 leading-none">
                {channelLogo.ratingText}
              </span>
            )}
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* 2. AUTO AD ENGINE PRE-BREAK CUE (5s -> 1s)                       */}
      {/* ================================================================ */}
      {adEngineCountdownSeconds !== null && adEngineCountdownSeconds > 0 && (
        <div
          className={`absolute ${
            isMiniPreview ? 'bottom-2 left-2' : 'bottom-14 left-5'
          } z-40 bg-slate-950/90 border border-amber-500/60 rounded-md px-2.5 py-1 shadow-xl backdrop-blur-md flex items-center gap-1.5 text-white`}
        >
          <span className="w-1.5 h-1.5 rounded-full bg-amber-400" />
          <span className="text-[11px] font-mono font-bold tracking-wide text-amber-300">
            Ad in <span className="tabular-nums text-white">{adEngineCountdownSeconds}s</span>
          </span>
        </div>
      )}

      {/* ================================================================ */}
      {/* 3. L-BAR SQUEEZE SPONSOR FRAME                                  */}
      {/* ================================================================ */}
      {onAirGraphic?.isActive && onAirGraphic.mode === 'l_bar' && (
        <div className="absolute inset-0 pointer-events-auto z-20 flex flex-col justify-between animate-fadeIn">
          {/* Left Vertical Column (20%) */}
          <div className="w-[22%] sm:w-[20%] h-full bg-gradient-to-b from-slate-950/95 via-slate-900/95 to-black/95 border-r border-slate-700/80 p-3 flex flex-col justify-between shadow-2xl">
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-1">
                <span className={`text-[9px] font-black font-mono px-2 py-0.5 rounded uppercase tracking-wider ${accent.badge}`}>
                  {onAirGraphic.badgeLabel || 'SPONSOR L-BAR'}
                </span>
                {onDismissGraphic && (
                  <button
                    type="button"
                    onClick={onDismissGraphic}
                    className="p-1 text-slate-400 hover:text-white rounded hover:bg-white/10"
                    title="Take graphic off air"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              {onAirGraphic.mediaUrl && onAirGraphic.mediaType === 'image' && (
                <img
                  src={onAirGraphic.mediaUrl}
                  alt={onAirGraphic.title}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className="w-full h-20 object-cover rounded-md border border-slate-700"
                />
              )}
              {onAirGraphic.mediaUrl && onAirGraphic.mediaType === 'video' && (
                <video
                  src={onAirGraphic.mediaUrl}
                  autoPlay
                  loop
                  muted
                  playsInline
                  onError={(e) => {
                    const vid = e.currentTarget;
                    if (vid.dataset.fallbackApplied !== '1') {
                      vid.dataset.fallbackApplied = '1';
                      vid.src = '/ads/ad_google_cloud.mp4';
                      vid.load();
                      vid.play().catch(() => {});
                    }
                  }}
                  className="w-full h-20 object-cover rounded-md border border-slate-700"
                />
              )}

              <div>
                <h4 className="text-xs sm:text-sm font-black text-white leading-tight">{onAirGraphic.title}</h4>
                {onAirGraphic.advertiser && (
                  <p className={`text-[10px] font-semibold mt-0.5 ${accent.text}`}>{onAirGraphic.advertiser}</p>
                )}
                {onAirGraphic.subtitle && (
                  <p className="text-[10px] text-slate-300 leading-snug mt-1.5 line-clamp-3">{onAirGraphic.subtitle}</p>
                )}
              </div>

              {onAirGraphic.promoCode && (
                <div className="bg-slate-900/90 border border-slate-700 rounded-lg p-1.5 text-center">
                  <span className="text-[8px] uppercase tracking-wider text-slate-400 font-mono block">Promo Code</span>
                  <span className="font-mono text-xs font-black text-amber-300 tracking-widest">
                    {onAirGraphic.promoCode}
                  </span>
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              {onAirGraphic.ctaUrl && (
                <a
                  href={onAirGraphic.ctaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`w-full py-1.5 font-bold text-[11px] rounded-md flex items-center justify-center gap-1 shadow transition-opacity hover:opacity-90 ${accent.bar}`}
                >
                  <span>{onAirGraphic.ctaText || 'Learn More'}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
              <div className="text-[9px] text-slate-400 text-center font-mono tabular-nums">
                {onAirGraphic.holdIndefinitely ? 'HOLD ON AIR' : `Ends in ${onAirGraphic.timeRemainingSeconds}s`}
              </div>
            </div>
          </div>

          {/* Bottom Bar (16%) */}
          <div className="w-full h-[16%] bg-slate-950/95 border-t border-slate-800 px-4 py-2 flex items-center justify-between text-xs text-slate-200">
            <div className="flex items-center gap-2 truncate">
              <Radio className="w-3.5 h-3.5 text-red-500 shrink-0" />
              <span className="font-mono font-bold text-white text-[11px] uppercase tracking-wider truncate">
                {onAirGraphic.advertiser || 'LIVE NETWORK PLAYOUT'} · {onAirGraphic.title}
              </span>
            </div>
            {!onAirGraphic.holdIndefinitely && onAirGraphic.durationSeconds > 0 && (
              <div className="flex items-center gap-2 shrink-0">
                <div className="w-24 h-1.5 bg-slate-800 rounded-full overflow-hidden">
                  <div
                    className={`h-full transition-all duration-1000 ease-linear ${accent.bar.split(' ')[0]}`}
                    style={{
                      width: `${Math.min(
                        100,
                        (onAirGraphic.timeRemainingSeconds / Math.max(1, onAirGraphic.durationSeconds)) * 100
                      )}%`,
                    }}
                  />
                </div>
                <span className="font-mono text-[10px] text-slate-300 font-bold tabular-nums">
                  {onAirGraphic.timeRemainingSeconds}s
                </span>
              </div>
            )}
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* 4. LOWER-THIRD CHYRON BAR (Broadcast TV Style)                   */}
      {/* ================================================================ */}
      {onAirGraphic?.isActive && onAirGraphic.mode === 'lower_third' && (
        <div
          className={`absolute ${
            isMiniPreview ? 'bottom-2 left-2 right-2' : 'bottom-14 left-5 right-5 sm:right-auto sm:max-w-2xl'
          } z-40 pointer-events-auto animate-fadeIn`}
        >
          <div className={`bg-slate-950/95 border ${accent.border} rounded-lg overflow-hidden shadow-2xl backdrop-blur-md flex items-stretch`}>
            {/* Optional Media Thumb */}
            {onAirGraphic.mediaUrl && onAirGraphic.mediaType === 'image' && (
              <img
                src={onAirGraphic.mediaUrl}
                alt={onAirGraphic.title}
                referrerPolicy="no-referrer"
                onError={(e) => {
                  e.currentTarget.style.display = 'none';
                }}
                className={`${isMiniPreview ? 'w-14' : 'w-20 sm:w-24'} object-cover shrink-0 border-r border-slate-800`}
              />
            )}
            {onAirGraphic.mediaUrl && onAirGraphic.mediaType === 'video' && (
              <video
                src={onAirGraphic.mediaUrl}
                autoPlay
                loop
                muted
                playsInline
                onError={(e) => {
                  const vid = e.currentTarget;
                  if (vid.dataset.fallbackApplied !== '1') {
                    vid.dataset.fallbackApplied = '1';
                    vid.src = '/ads/ad_google_cloud.mp4';
                    vid.load();
                    vid.play().catch(() => {});
                  }
                }}
                className={`${isMiniPreview ? 'w-14' : 'w-20 sm:w-24'} object-cover shrink-0 border-r border-slate-800`}
              />
            )}

            <div className="flex-1 min-w-0">
              {/* Top Tier: Badge + Advertiser + Timer */}
              <div className="flex items-center justify-between gap-2 bg-black/50 border-b border-slate-800/80 px-3 py-1">
                <div className="flex items-center gap-2 min-w-0">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider shrink-0 ${accent.badge}`}>
                    {onAirGraphic.badgeLabel || 'ON AIR'}
                  </span>
                  {onAirGraphic.advertiser && (
                    <span className="text-[11px] font-semibold text-slate-300 truncate">{onAirGraphic.advertiser}</span>
                  )}
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  {onAirGraphic.promoCode && (
                    <span className="font-mono text-[10px] font-bold text-amber-300 bg-slate-900 border border-slate-700 px-1.5 py-0.5 rounded">
                      {onAirGraphic.promoCode}
                    </span>
                  )}
                  <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                    {onAirGraphic.holdIndefinitely ? 'HOLD' : `${onAirGraphic.timeRemainingSeconds}s`}
                  </span>
                  {onDismissGraphic && (
                    <button
                      type="button"
                      onClick={onDismissGraphic}
                      className="p-0.5 text-slate-400 hover:text-white rounded"
                      title="Take off air"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>

              {/* Main Headline Tier */}
              <div className="px-3 py-2 flex items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className={`${isMiniPreview ? 'text-xs' : 'text-sm sm:text-base'} font-extrabold text-white truncate leading-tight`}>
                    {onAirGraphic.title}
                  </div>
                  {onAirGraphic.subtitle && (
                    <div className={`${isMiniPreview ? 'text-[10px]' : 'text-xs'} text-slate-300 truncate mt-0.5`}>
                      {onAirGraphic.subtitle}
                    </div>
                  )}
                </div>

                {onAirGraphic.ctaUrl && (
                  <a
                    href={onAirGraphic.ctaUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`px-2.5 py-1 rounded text-[11px] font-bold shrink-0 flex items-center gap-1 ${accent.bar}`}
                  >
                    <span>{onAirGraphic.ctaText || 'Open'}</span>
                    <ExternalLink className="w-3 h-3" />
                  </a>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* 5. CORNER PROMO / SPONSOR SPOTLIGHT CARD                         */}
      {/* ================================================================ */}
      {onAirGraphic?.isActive && onAirGraphic.mode === 'corner_promo' && (
        <div
          className={`absolute ${
            isMiniPreview ? 'bottom-2 right-2 w-56' : 'bottom-14 right-5 w-72 sm:w-80'
          } z-40 pointer-events-auto bg-slate-950/95 border ${accent.border} rounded-xl p-3 shadow-2xl backdrop-blur-md text-white space-y-2 animate-fadeIn`}
        >
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <span className={`inline-block px-2 py-0.5 rounded text-[9px] font-black uppercase tracking-wider ${accent.badge}`}>
                {onAirGraphic.badgeLabel || 'SPONSOR AD'}
              </span>
              <h5 className="text-xs sm:text-sm font-bold text-white mt-1 leading-tight">{onAirGraphic.title}</h5>
            </div>
            {onDismissGraphic && (
              <button
                type="button"
                onClick={onDismissGraphic}
                className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800 shrink-0"
                title="Take off air"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {onAirGraphic.mediaUrl && onAirGraphic.mediaType === 'image' && (
            <img
              src={onAirGraphic.mediaUrl}
              alt={onAirGraphic.title}
              referrerPolicy="no-referrer"
              onError={(e) => {
                e.currentTarget.style.display = 'none';
              }}
              className="w-full h-28 object-cover rounded-lg border border-slate-800"
            />
          )}
          {onAirGraphic.mediaUrl && onAirGraphic.mediaType === 'video' && (
            <video
              src={onAirGraphic.mediaUrl}
              autoPlay
              loop
              muted
              playsInline
              onError={(e) => {
                const vid = e.currentTarget;
                if (vid.dataset.fallbackApplied !== '1') {
                  vid.dataset.fallbackApplied = '1';
                  vid.src = '/ads/ad_google_cloud.mp4';
                  vid.load();
                  vid.play().catch(() => {});
                }
              }}
              className="w-full h-28 object-cover rounded-lg border border-slate-800"
            />
          )}

          {onAirGraphic.subtitle && (
            <p className="text-[11px] text-slate-300 leading-snug line-clamp-2">{onAirGraphic.subtitle}</p>
          )}

          <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-800/80 text-[10px]">
            {onAirGraphic.promoCode ? (
              <span className="font-mono bg-slate-900 border border-slate-700 px-2 py-0.5 rounded text-amber-300 font-bold">
                CODE: {onAirGraphic.promoCode}
              </span>
            ) : (
              <span className="text-slate-400 font-mono truncate">{onAirGraphic.advertiser}</span>
            )}

            <div className="flex items-center gap-2 shrink-0">
              <span className="font-mono text-slate-400 tabular-nums">
                {onAirGraphic.holdIndefinitely ? 'HOLD' : `${onAirGraphic.timeRemainingSeconds}s`}
              </span>
              {onAirGraphic.ctaUrl && (
                <a
                  href={onAirGraphic.ctaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={`px-2.5 py-1 rounded font-bold flex items-center gap-1 ${accent.bar}`}
                >
                  <span>{onAirGraphic.ctaText || 'Visit'}</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* 6. TOP BANNER / CONTINUITY RIBBON                                */}
      {/* ================================================================ */}
      {onAirGraphic?.isActive && onAirGraphic.mode === 'top_banner' && (
        <div
          className={`absolute ${
            hasTopOperatorHud && !isMiniPreview ? 'top-14' : 'top-3'
          } left-4 right-4 z-40 pointer-events-auto animate-fadeIn`}
        >
          <div className={`max-w-3xl mx-auto bg-slate-950/95 border ${accent.border} rounded-lg px-4 py-2 shadow-2xl backdrop-blur-md flex items-center justify-between gap-3`}>
            <div className="flex items-center gap-2.5 min-w-0">
              <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider shrink-0 ${accent.badge}`}>
                {onAirGraphic.badgeLabel || 'NOTICE'}
              </span>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-white truncate">{onAirGraphic.title}</div>
                {onAirGraphic.subtitle && (
                  <div className="text-[11px] text-slate-300 truncate">{onAirGraphic.subtitle}</div>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {onAirGraphic.promoCode && (
                <span className="font-mono text-[10px] font-bold text-amber-300 bg-slate-900 border border-slate-700 px-2 py-0.5 rounded">
                  {onAirGraphic.promoCode}
                </span>
              )}
              <span className="font-mono text-[10px] text-slate-400 tabular-nums">
                {onAirGraphic.holdIndefinitely ? 'HOLD' : `${onAirGraphic.timeRemainingSeconds}s`}
              </span>
              {onDismissGraphic && (
                <button
                  type="button"
                  onClick={onDismissGraphic}
                  className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* ================================================================ */}
      {/* 7. CENTER CUSTOM IMAGE / VIDEO SLATE / BREAKING SLATE            */}
      {/* ================================================================ */}
      {onAirGraphic?.isActive &&
        (onAirGraphic.mode === 'center_card' ||
          onAirGraphic.mode === 'custom_image' ||
          onAirGraphic.mode === 'breaking_slate') && (
          <div className="absolute inset-0 z-40 pointer-events-auto bg-black/75 backdrop-blur-sm flex items-center justify-center p-4 animate-fadeIn">
            <div className={`max-w-xl w-full bg-slate-950/95 border ${accent.border} rounded-xl overflow-hidden shadow-2xl`}>
              <div className="flex items-center justify-between px-4 py-2.5 bg-black/60 border-b border-slate-800">
                <div className="flex items-center gap-2">
                  <span className={`px-2 py-0.5 rounded text-[10px] font-black uppercase tracking-wider ${accent.badge}`}>
                    {onAirGraphic.badgeLabel || 'NETWORK SLATE'}
                  </span>
                  {onAirGraphic.advertiser && (
                    <span className="text-xs text-slate-300 font-medium">{onAirGraphic.advertiser}</span>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-mono text-[11px] text-slate-300 tabular-nums">
                    {onAirGraphic.holdIndefinitely ? 'HOLD ON AIR' : `${onAirGraphic.timeRemainingSeconds}s`}
                  </span>
                  {onDismissGraphic && (
                    <button
                      type="button"
                      onClick={onDismissGraphic}
                      className="p-1 text-slate-400 hover:text-white rounded hover:bg-slate-800"
                      title="Take off air"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  )}
                </div>
              </div>

              {onAirGraphic.mediaUrl && onAirGraphic.mediaType === 'image' && (
                <img
                  src={onAirGraphic.mediaUrl}
                  alt={onAirGraphic.title}
                  referrerPolicy="no-referrer"
                  onError={(e) => {
                    e.currentTarget.style.display = 'none';
                  }}
                  className={`w-full ${isMiniPreview ? 'max-h-32' : 'max-h-64'} object-contain bg-black`}
                />
              )}
              {onAirGraphic.mediaUrl && onAirGraphic.mediaType === 'video' && (
                <video
                  src={onAirGraphic.mediaUrl}
                  autoPlay
                  loop
                  muted={false}
                  playsInline
                  onLoadedData={(e) => {
                    const vid = e.currentTarget;
                    vid.play().catch(() => {
                      vid.muted = true;
                      vid.play().catch(() => {});
                    });
                  }}
                  onError={(e) => {
                    const vid = e.currentTarget;
                    if (vid.dataset.fallbackApplied !== '1') {
                      vid.dataset.fallbackApplied = '1';
                      vid.src = '/ads/ad_google_cloud.mp4';
                      vid.load();
                      vid.play().catch(() => {
                        vid.muted = true;
                        vid.play().catch(() => {});
                      });
                    }
                  }}
                  className={`w-full ${isMiniPreview ? 'max-h-32' : 'max-h-64'} object-contain bg-black`}
                />
              )}

              <div className="p-4 space-y-2">
                <h3 className={`${isMiniPreview ? 'text-sm' : 'text-lg sm:text-xl'} font-extrabold text-white leading-snug`}>
                  {onAirGraphic.title}
                </h3>
                {onAirGraphic.subtitle && (
                  <p className="text-xs sm:text-sm text-slate-300 leading-relaxed">{onAirGraphic.subtitle}</p>
                )}
                {(onAirGraphic.promoCode || onAirGraphic.ctaUrl) && (
                  <div className="flex items-center justify-between gap-3 pt-2 border-t border-slate-800">
                    {onAirGraphic.promoCode ? (
                      <span className="font-mono text-xs font-bold text-amber-300 bg-slate-900 border border-slate-700 px-2.5 py-1 rounded">
                        CODE: {onAirGraphic.promoCode}
                      </span>
                    ) : (
                      <span />
                    )}
                    {onAirGraphic.ctaUrl && (
                      <a
                        href={onAirGraphic.ctaUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className={`px-3.5 py-1.5 rounded-lg text-xs font-bold flex items-center gap-1.5 ${accent.bar}`}
                      >
                        <span>{onAirGraphic.ctaText || 'Learn More'}</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}
    </div>
  );
};
