import { useCallback, useEffect, useRef, useState } from 'react';
import type { CameraPermissionState } from '../types';

export interface UseWebcamResult {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  permissionState: CameraPermissionState;
  errorMessage: string | null;
  deviceLabel: string | null;
  isActive: boolean;
  startCamera: () => Promise<void>;
  stopCamera: () => void;
}

function mapMediaError(error: unknown): {
  state: CameraPermissionState;
  message: string;
} {
  if (error instanceof DOMException) {
    switch (error.name) {
      case 'NotAllowedError':
      case 'PermissionDeniedError':
        return {
          state: 'denied',
          message:
            'Camera permission was denied. Allow camera access in your browser site settings, then click Retry Camera.',
        };
      case 'NotFoundError':
      case 'DevicesNotFoundError':
        return {
          state: 'error',
          message:
            'No camera device was detected on this system. Connect a webcam and try again.',
        };
      case 'NotReadableError':
      case 'TrackStartError':
        return {
          state: 'error',
          message:
            'Your camera appears to be in use by another application or browser tab.',
        };
      case 'OverconstrainedError':
        return {
          state: 'error',
          message:
            'The connected camera could not satisfy the requested video settings.',
        };
      default:
        return {
          state: 'error',
          message: error.message || 'Unable to access the camera.',
        };
    }
  }

  return {
    state: 'error',
    message:
      error instanceof Error
        ? error.message
        : 'An unexpected error occurred while accessing the camera.',
  };
}

/**
 * Manages browser webcam preview lifecycle via navigator.mediaDevices.getUserMedia
 * with explicit permission states and automatic track cleanup on unmount.
 */
export function useWebcam(): UseWebcamResult {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);

  const isSupported =
    typeof navigator !== 'undefined' &&
    typeof navigator.mediaDevices?.getUserMedia === 'function';

  const [permissionState, setPermissionState] = useState<CameraPermissionState>(
    isSupported ? 'idle' : 'unsupported'
  );
  const [errorMessage, setErrorMessage] = useState<string | null>(
    isSupported
      ? null
      : 'Camera capture is not supported in this browser or insecure context (HTTPS/localhost required).'
  );
  const [deviceLabel, setDeviceLabel] = useState<string | null>(null);

  const stopTracks = useCallback(() => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setDeviceLabel(null);
  }, []);

  const stopCamera = useCallback(() => {
    stopTracks();
    setErrorMessage(null);
    setPermissionState(isSupported ? 'idle' : 'unsupported');
  }, [isSupported, stopTracks]);

  const startCamera = useCallback(async () => {
    if (!isSupported) {
      setPermissionState('unsupported');
      setErrorMessage(
        'Camera capture is not supported in this browser or requires HTTPS/localhost.'
      );
      return;
    }

    stopTracks();
    setErrorMessage(null);
    setPermissionState('requesting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
        audio: false,
      });

      streamRef.current = stream;
      const videoTrack = stream.getVideoTracks()[0];
      setDeviceLabel(videoTrack?.label || 'Active Camera');
      setPermissionState('granted');
    } catch (err) {
      stopTracks();
      const mapped = mapMediaError(err);
      setPermissionState(mapped.state);
      setErrorMessage(mapped.message);
    }
  }, [isSupported, stopTracks]);

  // Attach active MediaStream whenever the <video> element renders or stream changes.
  useEffect(() => {
    if (
      permissionState === 'granted' &&
      videoRef.current &&
      streamRef.current
    ) {
      videoRef.current.srcObject = streamRef.current;
    }
  }, [permissionState]);

  // Ensure hardware camera tracks are released when leaving the dashboard.
  useEffect(() => {
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  return {
    videoRef,
    permissionState,
    errorMessage,
    deviceLabel,
    isActive: permissionState === 'granted',
    startCamera,
    stopCamera,
  };
}
