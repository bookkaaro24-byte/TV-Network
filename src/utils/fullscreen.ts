/**
 * Cross-browser Fullscreen API & Orientation Lock utility for iOS, Android, and Desktop.
 * Handles standard Fullscreen API + WebKit vendor prefixes + reliable native-support detection.
 */

export function getActiveFullscreenElement(): Element | null {
  if (typeof document === 'undefined') return null;
  const doc = document as Document & {
    webkitFullscreenElement?: Element | null;
    mozFullScreenElement?: Element | null;
    msFullscreenElement?: Element | null;
  };
  return (
    doc.fullscreenElement ||
    doc.webkitFullscreenElement ||
    doc.mozFullScreenElement ||
    doc.msFullscreenElement ||
    null
  );
}

export async function requestElementFullscreen(el: HTMLElement | null): Promise<boolean> {
  if (!el || typeof document === 'undefined') return false;

  const target = el as HTMLElement & {
    webkitRequestFullscreen?: (options?: unknown) => Promise<void> | void;
    mozRequestFullScreen?: () => Promise<void> | void;
    msRequestFullscreen?: () => Promise<void> | void;
  };

  try {
    if (typeof target.requestFullscreen === 'function') {
      try {
        await target.requestFullscreen({ navigationUI: 'hide' } as FullscreenOptions);
      } catch {
        await target.requestFullscreen();
      }
      return Boolean(getActiveFullscreenElement());
    }

    if (typeof target.webkitRequestFullscreen === 'function') {
      const maybePromise = target.webkitRequestFullscreen();
      if (maybePromise && typeof (maybePromise as Promise<void>).then === 'function') {
        await maybePromise;
      } else {
        // Safari's webkitRequestFullscreen returns void and updates element async
        await new Promise((r) => setTimeout(r, 80));
      }
      return Boolean(getActiveFullscreenElement());
    }

    if (typeof target.mozRequestFullScreen === 'function') {
      await target.mozRequestFullScreen();
      return Boolean(getActiveFullscreenElement());
    }

    if (typeof target.msRequestFullscreen === 'function') {
      await target.msRequestFullscreen();
      return Boolean(getActiveFullscreenElement());
    }
  } catch {
    return false;
  }

  return false;
}

export async function exitDocumentFullscreen(): Promise<void> {
  if (typeof document === 'undefined') return;
  const doc = document as Document & {
    webkitExitFullscreen?: () => Promise<void> | void;
    mozCancelFullScreen?: () => Promise<void> | void;
    msExitFullscreen?: () => Promise<void> | void;
  };

  if (!getActiveFullscreenElement()) return;

  try {
    if (typeof doc.exitFullscreen === 'function') {
      await doc.exitFullscreen();
      return;
    }
    if (typeof doc.webkitExitFullscreen === 'function') {
      const res = doc.webkitExitFullscreen();
      if (res && typeof (res as Promise<void>).then === 'function') {
        await res;
      }
      return;
    }
    if (typeof doc.mozCancelFullScreen === 'function') {
      await doc.mozCancelFullScreen();
      return;
    }
    if (typeof doc.msExitFullscreen === 'function') {
      await doc.msExitFullscreen();
    }
  } catch {}
}

export async function lockLandscapeOrientation(): Promise<boolean> {
  if (typeof screen === 'undefined') return false;
  try {
    const orientation = screen.orientation as ScreenOrientation & {
      lock?: (orientation: string) => Promise<void>;
    };
    if (orientation && typeof orientation.lock === 'function') {
      await orientation.lock('landscape');
      return true;
    }
  } catch {}
  return false;
}

export function unlockOrientation(): void {
  if (typeof screen === 'undefined') return;
  try {
    const orientation = screen.orientation as ScreenOrientation & {
      unlock?: () => void;
    };
    if (orientation && typeof orientation.unlock === 'function') {
      orientation.unlock();
    }
  } catch {}
}

export function addFullscreenChangeListener(handler: () => void): () => void {
  if (typeof document === 'undefined') return () => {};
  const events = [
    'fullscreenchange',
    'webkitfullscreenchange',
    'mozfullscreenchange',
    'MSFullscreenChange',
    'fullscreenerror',
    'webkitfullscreenerror',
  ];
  events.forEach((evt) => document.addEventListener(evt, handler));
  return () => {
    events.forEach((evt) => document.removeEventListener(evt, handler));
  };
}
