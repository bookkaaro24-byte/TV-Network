/**
 * ChannelBrandIcon - Crisp SVG & Lucide Brand Emblems for Free Digital Channels
 * Zero unverified external images; crisp sport, category, and station call-sign badges.
 */

import React from 'react';
import {
  Activity,
  BookOpen,
  Briefcase,
  CircleDot,
  Clapperboard,
  Coffee,
  Compass,
  Cpu,
  Film,
  Flag,
  Flame,
  Gamepad2,
  Globe,
  GraduationCap,
  Headphones,
  Laugh,
  Medal,
  Mic2,
  Music,
  Newspaper,
  Orbit,
  Radio,
  Rocket,
  Shield,
  Smile,
  Sparkles,
  Target,
  TrendingUp,
  Trophy,
  Tv,
  Waves,
  Zap,
} from 'lucide-react';

export type ChannelIconKey =
  | 'football'
  | 'cricket'
  | 'motorsport'
  | 'tennis'
  | 'basketball'
  | 'baseball'
  | 'hockey'
  | 'combat'
  | 'golf'
  | 'extreme'
  | 'multisport'
  | 'news'
  | 'business'
  | 'movies'
  | 'entertainment'
  | 'comedy'
  | 'science'
  | 'music'
  | 'documentary'
  | 'kids'
  | 'religious'
  | 'educational'
  | 'lifestyle';

export interface ChannelBrandIconProps {
  iconKey: ChannelIconKey;
  shortCode: string;
  brandColor?: string;
  size?: 'sm' | 'md' | 'lg';
}

function getIconNode(key: ChannelIconKey, sizeClass: string) {
  switch (key) {
    case 'football':
      return <Trophy className={sizeClass} />;
    case 'cricket':
      return <Target className={sizeClass} />;
    case 'motorsport':
      return <Flag className={sizeClass} />;
    case 'tennis':
      return <Zap className={sizeClass} />;
    case 'basketball':
      return <Medal className={sizeClass} />;
    case 'baseball':
      return <CircleDot className={sizeClass} />;
    case 'hockey':
      return <Shield className={sizeClass} />;
    case 'combat':
      return <Flame className={sizeClass} />;
    case 'golf':
      return <Compass className={sizeClass} />;
    case 'extreme':
      return <Waves className={sizeClass} />;
    case 'multisport':
      return <Activity className={sizeClass} />;
    case 'news':
      return <Newspaper className={sizeClass} />;
    case 'business':
      return <TrendingUp className={sizeClass} />;
    case 'movies':
      return <Clapperboard className={sizeClass} />;
    case 'entertainment':
      return <Sparkles className={sizeClass} />;
    case 'comedy':
      return <Laugh className={sizeClass} />;
    case 'science':
      return <Rocket className={sizeClass} />;
    case 'music':
      return <Headphones className={sizeClass} />;
    case 'documentary':
      return <Globe className={sizeClass} />;
    case 'kids':
      return <Smile className={sizeClass} />;
    case 'religious':
      return <BookOpen className={sizeClass} />;
    case 'educational':
      return <GraduationCap className={sizeClass} />;
    case 'lifestyle':
      return <Coffee className={sizeClass} />;
    default:
      return <Tv className={sizeClass} />;
  }
}

export function getCategoryIcon(category: string, className = 'w-3.5 h-3.5') {
  const lower = category.toLowerCase();
  if (lower.includes('sport')) return <Trophy className={className} />;
  if (lower.includes('news')) return <Newspaper className={className} />;
  if (lower.includes('business') || lower.includes('finance')) return <Briefcase className={className} />;
  if (lower.includes('movie') || lower.includes('cinema')) return <Film className={className} />;
  if (lower.includes('comedy')) return <Laugh className={className} />;
  if (lower.includes('entertain')) return <Sparkles className={className} />;
  if (lower.includes('science') || lower.includes('space') || lower.includes('tech')) return <Cpu className={className} />;
  if (lower.includes('music')) return <Music className={className} />;
  if (lower.includes('doc')) return <Orbit className={className} />;
  if (lower.includes('kid') || lower.includes('family')) return <Gamepad2 className={className} />;
  if (lower.includes('relig')) return <BookOpen className={className} />;
  if (lower.includes('educat')) return <GraduationCap className={className} />;
  if (lower.includes('life')) return <Coffee className={className} />;
  if (lower.includes('radio') || lower.includes('audio')) return <Mic2 className={className} />;
  return <Radio className={className} />;
}

export const ChannelBrandIcon: React.FC<ChannelBrandIconProps> = ({
  iconKey,
  shortCode,
  brandColor = '#2563eb',
  size = 'md',
}) => {
  const boxClass =
    size === 'sm'
      ? 'w-10 h-10 rounded-lg text-[9px]'
      : size === 'lg'
      ? 'w-14 h-14 rounded-2xl text-[11px]'
      : 'w-12 h-12 rounded-xl text-[10px]';

  const iconClass =
    size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-6 h-6' : 'w-5 h-5';

  return (
    <div
      className={`${boxClass} shrink-0 flex flex-col items-center justify-center border border-white/20 text-white font-mono font-black tracking-tight shadow-md select-none`}
      style={{
        background: `linear-gradient(135deg, ${brandColor}dd 0%, #090d16 100%)`,
      }}
      aria-hidden="true"
    >
      {getIconNode(iconKey, iconClass)}
      <span className="leading-none mt-1 uppercase tracking-tighter opacity-95">
        {shortCode.slice(0, 4)}
      </span>
    </div>
  );
};

export interface ResilientChannelLogoProps {
  logoUrl?: string | null;
  alt: string;
  iconKey?: ChannelIconKey;
  shortCode?: string;
  brandColor?: string;
  className?: string;
  fallbackSize?: 'sm' | 'md' | 'lg';
  lazy?: boolean;
}

export const ResilientChannelLogo: React.FC<ResilientChannelLogoProps> = ({
  logoUrl,
  alt,
  iconKey = 'entertainment',
  shortCode,
  brandColor = '#2563eb',
  className = 'w-10 h-10 rounded-xl object-contain bg-black border border-slate-700 shrink-0',
  fallbackSize = 'sm',
  lazy = true,
}) => {
  const [failed, setFailed] = React.useState(false);

  React.useEffect(() => {
    setFailed(false);
  }, [logoUrl]);

  const cleanSrc = (logoUrl || '').trim();
  if (!cleanSrc || failed) {
    const derivedCode =
      (shortCode || alt || 'TV')
        .replace(/[^A-Za-z0-9]/g, '')
        .toUpperCase()
        .slice(0, 4) || 'TV';
    return (
      <ChannelBrandIcon
        iconKey={iconKey}
        shortCode={derivedCode}
        brandColor={brandColor}
        size={fallbackSize}
      />
    );
  }

  return (
    <img
      src={cleanSrc}
      alt={alt}
      referrerPolicy="no-referrer"
      loading={lazy ? 'lazy' : undefined}
      decoding="async"
      onError={() => setFailed(true)}
      className={className}
    />
  );
};

export default ChannelBrandIcon;
