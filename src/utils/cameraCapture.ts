export interface CameraCaptureResult {
  stream: MediaStream | null;
  cameraId: string;
  micId: string;
  hasAudio: boolean;
  cameras: MediaDeviceInfo[];
  mics: MediaDeviceInfo[];
  errorCode:
    | 'OK'
    | 'CANCELLED'
    | 'API_UNAVAILABLE'
    | 'PERMISSION_DENIED'
    | 'DEVICE_IN_USE'
    | 'NO_CAMERA'
    | 'UNKNOWN';
  errorMessage: string | null;
  audioWarning: string | null;
}

export interface CameraCaptureOptions {
  preferredCameraId?: string;
  preferredMicId?: string;
  includeAudio?: boolean;
  existingStreamsToRelease?: Array<MediaStream | null | undefined>;
  isCancelled?: () => boolean;
}

function isPolicyOrPermissionError(err: any): boolean {
  const name = err?.name || '';
  const msg = (err?.message || '').toLowerCase();
  return (
    name === 'NotAllowedError' ||
    name === 'PermissionDeniedError' ||
    name === 'SecurityError' ||
    msg.includes('permissions policy') ||
    msg.includes('disallowed') ||
    msg.includes('permission denied')
  );
}

function isDeviceInUseError(err: any): boolean {
  const name = err?.name || '';
  const msg = (err?.message || '').toLowerCase();
  return (
    name === 'NotReadableError' ||
    name === 'TrackStartError' ||
    msg.includes('in use') ||
    msg.includes('could not start video source') ||
    msg.includes('device in use')
  );
}

function isNoCameraError(err: any): boolean {
  const name = err?.name || '';
  return name === 'NotFoundError' || name === 'DevicesNotFoundError';
}

export async function listMediaInputDevices(): Promise<{
  cameras: MediaDeviceInfo[];
  mics: MediaDeviceInfo[];
}> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.enumerateDevices) {
    return { cameras: [], mics: [] };
  }
  try {
    const devices = await navigator.mediaDevices.enumerateDevices();
    return {
      cameras: devices.filter((d) => d.kind === 'videoinput'),
      mics: devices.filter((d) => d.kind === 'audioinput'),
    };
  } catch {
    return { cameras: [], mics: [] };
  }
}

export async function acquireWebcamStream(
  options: CameraCaptureOptions = {}
): Promise<CameraCaptureResult> {
  const {
    preferredCameraId,
    preferredMicId,
    includeAudio = true,
    existingStreamsToRelease = [],
    isCancelled,
  } = options;

  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      stream: null,
      cameraId: '',
      micId: '',
      hasAudio: false,
      cameras: [],
      mics: [],
      errorCode: 'API_UNAVAILABLE',
      errorMessage:
        'Webcam API (getUserMedia) is unavailable in this browser view. Click "Open in New Tab" to connect your camera.',
      audioWarning: null,
    };
  }

  // Stop any previously held camera tracks first so the OS/browser driver releases hardware cleanly
  let releasedAnyTrack = false;
  for (const s of existingStreamsToRelease) {
    if (!s) continue;
    for (const t of s.getTracks()) {
      if (t.readyState === 'live') {
        releasedAnyTrack = true;
      }
      try {
        t.stop();
      } catch {}
    }
  }
  if (releasedAnyTrack) {
    await new Promise((r) => setTimeout(r, 150));
  }

  if (isCancelled?.()) {
    return {
      stream: null,
      cameraId: '',
      micId: '',
      hasAudio: false,
      cameras: [],
      mics: [],
      errorCode: 'CANCELLED',
      errorMessage: null,
      audioWarning: null,
    };
  }

  // Acquire VIDEO ONLY first so a missing/busy/blocked microphone never blocks the webcam
  const baseVideoTiers: MediaStreamConstraints[] = [];
  if (preferredCameraId) {
    baseVideoTiers.push(
      {
        video: {
          deviceId: { exact: preferredCameraId },
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      },
      { video: { deviceId: { exact: preferredCameraId } }, audio: false }
    );
  }
  baseVideoTiers.push(
    { video: { width: { ideal: 1280 }, height: { ideal: 720 } }, audio: false },
    { video: true, audio: false }
  );

  let videoStream: MediaStream | null = null;
  let lastError: any = null;
  let abortedForPermission = false;

  const tryConstraints = async (constraints: MediaStreamConstraints): Promise<MediaStream | null> => {
    if (isCancelled?.()) return null;
    try {
      const attempt = await navigator.mediaDevices.getUserMedia(constraints);
      if (isCancelled?.()) {
        attempt.getTracks().forEach((t) => t.stop());
        return null;
      }
      const liveVideo = attempt.getVideoTracks().some((t) => t.readyState === 'live');
      if (liveVideo) {
        return attempt;
      }
      attempt.getTracks().forEach((t) => t.stop());
      return null;
    } catch (err) {
      lastError = err;
      if (isPolicyOrPermissionError(err)) {
        abortedForPermission = true;
      }
      return null;
    }
  };

  for (let i = 0; i < baseVideoTiers.length; i++) {
    const attempt = await tryConstraints(baseVideoTiers[i]);
    if (isCancelled?.()) {
      if (attempt) attempt.getTracks().forEach((t) => t.stop());
      return {
        stream: null,
        cameraId: '',
        micId: '',
        hasAudio: false,
        cameras: [],
        mics: [],
        errorCode: 'CANCELLED',
        errorMessage: null,
        audioWarning: null,
      };
    }
    if (attempt) {
      videoStream = attempt;
      break;
    }
    if (abortedForPermission) {
      break;
    }
    if (i < baseVideoTiers.length - 1) {
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  // If default video tiers failed (except permission denial), enumerate all physical videoinput devices and try each
  if (!videoStream && !abortedForPermission) {
    const { cameras } = await listMediaInputDevices();
    for (const cam of cameras) {
      if (!cam.deviceId || cam.deviceId === preferredCameraId) continue;
      if (isCancelled?.()) break;
      const attempt = await tryConstraints({
        video: { deviceId: { exact: cam.deviceId } },
        audio: false,
      });
      if (attempt) {
        videoStream = attempt;
        break;
      }
      if (abortedForPermission) break;
      await new Promise((r) => setTimeout(r, 120));
    }
  }

  if (isCancelled?.()) {
    if (videoStream) videoStream.getTracks().forEach((t) => t.stop());
    return {
      stream: null,
      cameraId: '',
      micId: '',
      hasAudio: false,
      cameras: [],
      mics: [],
      errorCode: 'CANCELLED',
      errorMessage: null,
      audioWarning: null,
    };
  }

  if (!videoStream || videoStream.getVideoTracks().length === 0) {
    if (videoStream) {
      videoStream.getTracks().forEach((t) => t.stop());
    }
    const { cameras, mics } = await listMediaInputDevices();
    if (isDeviceInUseError(lastError)) {
      return {
        stream: null,
        cameraId: '',
        micId: '',
        hasAudio: false,
        cameras,
        mics,
        errorCode: 'DEVICE_IN_USE',
        errorMessage:
          'Your webcam is currently in use by another app or browser tab. Close the other camera app and click "Retry Webcam".',
        audioWarning: null,
      };
    }
    if (isPolicyOrPermissionError(lastError)) {
      return {
        stream: null,
        cameraId: '',
        micId: '',
        hasAudio: false,
        cameras,
        mics,
        errorCode: 'PERMISSION_DENIED',
        errorMessage:
          'Camera access was blocked or denied. Allow Camera in your browser address bar, or click "Open in New Tab" if running inside an embedded preview.',
        audioWarning: null,
      };
    }
    if (isNoCameraError(lastError) || cameras.length === 0) {
      return {
        stream: null,
        cameraId: '',
        micId: '',
        hasAudio: false,
        cameras,
        mics,
        errorCode: 'NO_CAMERA',
        errorMessage:
          'No webcam hardware was detected. Connect or enable your camera and click "Retry Webcam".',
        audioWarning: null,
      };
    }
    return {
      stream: null,
      cameraId: '',
      micId: '',
      hasAudio: false,
      cameras,
      mics,
      errorCode: 'UNKNOWN',
      errorMessage: `Could not connect webcam (${lastError?.message || 'camera unavailable'}). Click "Retry Webcam" or "Open in New Tab".`,
      audioWarning: null,
    };
  }

  // Video track succeeded — ensure track is enabled
  videoStream.getVideoTracks().forEach((t) => {
    t.enabled = true;
  });

  // Optionally acquire microphone separately so mic issues never break webcam video
  let audioStream: MediaStream | null = null;
  let audioWarning: string | null = null;
  if (includeAudio) {
    const audioAttempts: MediaStreamConstraints[] = [];
    if (preferredMicId) {
      audioAttempts.push({ audio: { deviceId: { exact: preferredMicId } }, video: false });
    }
    audioAttempts.push({ audio: true, video: false });

    for (const aConstraint of audioAttempts) {
      if (isCancelled?.()) break;
      try {
        const aRes = await navigator.mediaDevices.getUserMedia(aConstraint);
        if (aRes.getAudioTracks().some((t) => t.readyState === 'live')) {
          audioStream = aRes;
          break;
        }
        aRes.getTracks().forEach((t) => t.stop());
      } catch (aErr: any) {
        audioWarning = aErr?.message || 'Microphone unavailable';
      }
    }
  }

  if (isCancelled?.()) {
    videoStream.getTracks().forEach((t) => t.stop());
    if (audioStream) audioStream.getTracks().forEach((t) => t.stop());
    return {
      stream: null,
      cameraId: '',
      micId: '',
      hasAudio: false,
      cameras: [],
      mics: [],
      errorCode: 'CANCELLED',
      errorMessage: null,
      audioWarning: null,
    };
  }

  const combinedStream = new MediaStream();
  videoStream.getVideoTracks().forEach((t) => combinedStream.addTrack(t));
  if (audioStream) {
    audioStream.getAudioTracks().forEach((t) => {
      t.enabled = true;
      combinedStream.addTrack(t);
    });
    audioWarning = null;
  }

  const activeVideoTrack = combinedStream.getVideoTracks()[0];
  const activeAudioTrack = combinedStream.getAudioTracks()[0];
  const { cameras, mics } = await listMediaInputDevices();

  return {
    stream: combinedStream,
    cameraId: activeVideoTrack?.getSettings?.()?.deviceId || cameras[0]?.deviceId || '',
    micId: activeAudioTrack?.getSettings?.()?.deviceId || mics[0]?.deviceId || '',
    hasAudio: Boolean(activeAudioTrack && activeAudioTrack.readyState === 'live'),
    cameras,
    mics,
    errorCode: 'OK',
    errorMessage: null,
    audioWarning,
  };
}

export async function replaceStreamMicrophoneTrack(
  stream: MediaStream,
  preferredMicId?: string
): Promise<{ stream: MediaStream; micId: string; hasAudio: boolean; errorMessage: string | null }> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
    return {
      stream,
      micId: '',
      hasAudio: stream.getAudioTracks().some((t) => t.readyState === 'live'),
      errorMessage: 'Microphone API unavailable in this context.',
    };
  }

  // Stop previous audio tracks cleanly before opening the newly selected microphone
  const oldAudioTracks = stream.getAudioTracks();
  for (const t of oldAudioTracks) {
    stream.removeTrack(t);
    try {
      t.stop();
    } catch {}
  }

  const attempts: MediaStreamConstraints[] = [];
  if (preferredMicId) {
    attempts.push({ audio: { deviceId: { exact: preferredMicId } }, video: false });
  }
  attempts.push({ audio: true, video: false });

  let lastErr: any = null;
  for (const constraint of attempts) {
    try {
      const audioRes = await navigator.mediaDevices.getUserMedia(constraint);
      const track = audioRes.getAudioTracks().find((t) => t.readyState === 'live');
      if (track) {
        track.enabled = true;
        stream.addTrack(track);
        return {
          stream,
          micId: track.getSettings?.()?.deviceId || preferredMicId || '',
          hasAudio: true,
          errorMessage: null,
        };
      }
      audioRes.getTracks().forEach((t) => t.stop());
    } catch (err) {
      lastErr = err;
    }
  }

  return {
    stream,
    micId: '',
    hasAudio: false,
    errorMessage: lastErr?.message || 'Unable to connect selected microphone.',
  };
}
