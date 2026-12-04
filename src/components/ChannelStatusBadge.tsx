import React from 'react';
import { AlertTriangle } from 'lucide-react';
import { ChannelPlayoutHealth, ChannelPlayoutStatus } from '../types/broadcast';

interface ChannelStatusBadgeProps {
  status: ChannelPlayoutStatus;
  rawHealth?: ChannelPlayoutHealth['rawHealth'];
  reason?: string;
  isOnRedSurface?: boolean;
  compact?: boolean;
  dotOnly?: boolean;
  className?: string;
}

export const ChannelStatusBadge: React.FC<ChannelStatusBadgeProps> = ({
  status,
  rawHealth,
  reason,
  isOnRedSurface = false,
  compact = false,
  dotOnly = false,
  className = '',
}) => {
  const isBuffering = status === 'ON AIR' && rawHealth === 'buffering';
  const isRecovering = status === 'ERROR' && rawHealth === 'recovering';

  const tooltipText = reason
    ? `${status}${isBuffering ? ' (Buffering)' : isRecovering ? ' (Failover Recovering)' : ''} — ${reason}`
    : status;

  if (dotOnly) {
    const dotClass =
      status === 'ON AIR'
        ? isBuffering
          ? 'bg-amber-400'
          : 'bg-emerald-400'
        : status === 'ERROR'
        ? 'bg-red-500'
        : 'bg-slate-400';

    return (
      <span
        title={tooltipText}
        aria-label={`Channel status: ${tooltipText}`}
        className={`relative inline-flex items-center justify-center shrink-0 ${className}`}
      >
        <span className={`w-1.5 h-1.5 rounded-full ${dotClass}`} />
      </span>
    );
  }

  let badgeClasses = '';
  if (status === 'ON AIR') {
    if (isBuffering) {
      badgeClasses = isOnRedSurface
        ? 'bg-black/55 border-amber-300/80 text-amber-200'
        : 'bg-amber-950/90 border-amber-500/60 text-amber-300';
    } else {
      badgeClasses = isOnRedSurface
        ? 'bg-black/45 border-emerald-400/75 text-emerald-300'
        : 'bg-emerald-950/90 border-emerald-500/60 text-emerald-300';
    }
  } else if (status === 'ERROR') {
    badgeClasses = isOnRedSurface
      ? 'bg-black/90 border-amber-300 text-red-300'
      : 'bg-red-950/95 border-red-500/80 text-red-300';
  } else {
    badgeClasses = isOnRedSurface
      ? 'bg-black/45 border-white/30 text-slate-200'
      : 'bg-slate-800/90 border-slate-700 text-slate-400';
  }

  const sizeClasses = compact
    ? 'px-1.5 py-0.5 text-[9px] gap-1'
    : 'px-2 py-0.5 text-[10px] gap-1.5';

  return (
    <span
      title={tooltipText}
      aria-label={`Channel status: ${tooltipText}`}
      className={`inline-flex items-center rounded border font-mono font-bold uppercase tracking-wider leading-none shrink-0 ${sizeClasses} ${badgeClasses} ${className}`}
    >
      {status === 'ERROR' ? (
        <AlertTriangle className={compact ? 'w-2.5 h-2.5 text-red-400 shrink-0' : 'w-3 h-3 text-red-400 shrink-0'} />
      ) : status === 'ON AIR' ? (
        <span
          className={`w-1.5 h-1.5 rounded-full shrink-0 ${
            isBuffering ? 'bg-amber-400' : 'bg-emerald-400'
          }`}
        />
      ) : (
        <span className="w-1.5 h-1.5 rounded-full shrink-0 bg-slate-500" />
      )}
      <span>{status}</span>
    </span>
  );
};

export default ChannelStatusBadge;
