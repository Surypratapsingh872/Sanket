import { useCallback, useEffect, useRef, useState } from 'react';
import { buildWsUrl } from '../services/apiClient';
import type {
  ExtractionDiagnostics,
  LandmarkCounts,
  LandmarkExtractionSnapshot,
  LandmarkPoint,
  LandmarkProcessingStatus,
  LandmarkSocketStatus,
  LandmarkStreamMetrics,
} from '../types';

const DEFAULT_LANDMARK_WS_URL =
  import.meta.env.VITE_LANDMARK_WS_URL || buildWsUrl('/ws/landmarks');

const DEFAULT_CAPTURE_WIDTH =
  Number(import.meta.env.VITE_LANDMARK_CAPTURE_WIDTH) || 480;
const DEFAULT_JPEG_QUALITY =
  Number(import.meta.env.VITE_LANDMARK_JPEG_QUALITY) || 0.8;

const MIN_CAPTURE_INTERVAL_MS = 20; // Adaptive pace limited by 1-in-flight; caps max bursts at <=50 FPS
const MAX_IN_FLIGHT_MS = 2000;
const MLF1_HEADER_BYTES = 16;
const MLF1_MAGIC = [0x4d, 0x4c, 0x46, 0x31] as const;

function buildBinaryFramePacket(
  frameSeq: number,
  clientTimestampMs: number,
  jpegBuffer: ArrayBuffer
): ArrayBuffer {
  const packet = new Uint8Array(MLF1_HEADER_BYTES + jpegBuffer.byteLength);
  packet.set(MLF1_MAGIC, 0);
  const view = new DataView(packet.buffer);
  view.setUint32(4, frameSeq >>> 0, true);
  view.setFloat64(8, clientTimestampMs, true);
  packet.set(new Uint8Array(jpegBuffer), MLF1_HEADER_BYTES);
  return packet.buffer;
}

interface ServerReadyMessage {
  type: 'ready';
  mediapipe_ready?: boolean;
  model_complexity?: number;
  binary_frames_supported?: boolean;
  server_timestamp_ms?: number;
}

interface ServerLandmarksMessage {
  type: 'landmarks';
  processing_status?: LandmarkProcessingStatus;
  frame_id?: string | null;
  frame_seq?: number | null;
  client_timestamp_ms?: number | null;
  server_timestamp_ms: number;
  processing_ms: number;
  decode_ms?: number | null;
  inference_ms?: number | null;
  queue_wait_ms?: number | null;
  dropped_frames?: number;
  image_width: number;
  image_height: number;
  landmarks: {
    pose: LandmarkPoint[];
    face: LandmarkPoint[];
    left_hand: LandmarkPoint[];
    right_hand: LandmarkPoint[];
    unknown_hands?: LandmarkPoint[][];
    counts: LandmarkCounts;
  };
  diagnostics?: ExtractionDiagnostics | null;
}

interface ServerErrorMessage {
  type: 'error';
  error: string;
  server_timestamp_ms?: number;
}

interface ServerPongMessage {
  type: 'pong';
  client_timestamp_ms?: number | null;
  server_timestamp_ms?: number;
}

type ServerMessage =
  | ServerReadyMessage
  | ServerLandmarksMessage
  | ServerErrorMessage
  | ServerPongMessage;

export interface UseLandmarkStreamOptions {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  isCameraActive: boolean;
  wsUrl?: string;
  captureWidth?: number;
  jpegQuality?: number;
  transportMode?: 'binary' | 'base64';
}

export interface UseLandmarkStreamResult {
  wsUrl: string;
  socketStatus: LandmarkSocketStatus;
  mediapipeReady: boolean;
  socketError: string | null;
  processingError: string | null;
  latestSnapshot: LandmarkExtractionSnapshot | null;
  metrics: LandmarkStreamMetrics;
  isStreamingEnabled: boolean;
  connect: () => void;
  disconnect: () => void;
}

const initialMetrics: LandmarkStreamMetrics = {
  framesSent: 0,
  framesProcessed: 0,
  fps: 0,
  lastProcessingMs: null,
  lastDecodeMs: null,
  lastInferenceMs: null,
  lastQueueWaitMs: null,
  droppedFrames: 0,
  roundTripLatencyMs: null,
  transportMode: 'binary',
  captureResolution: null,
};

/**
 * Streams live webcam frames over WebSocket (binary JPEG by default) to the
 * FastAPI MediaPipe backend and tracks landmark coordinates, stage timings,
 * and round-trip latency while keeping local video preview independent of inference.
 */
export function useLandmarkStream({
  videoRef,
  isCameraActive,
  wsUrl = DEFAULT_LANDMARK_WS_URL,
  captureWidth = DEFAULT_CAPTURE_WIDTH,
  jpegQuality = DEFAULT_JPEG_QUALITY,
  transportMode = 'binary',
}: UseLandmarkStreamOptions): UseLandmarkStreamResult {
  const [socketStatus, setSocketStatus] =
    useState<LandmarkSocketStatus>('disconnected');
  const [mediapipeReady, setMediapipeReady] = useState(false);
  const [socketError, setSocketError] = useState<string | null>(null);
  const [processingError, setProcessingError] = useState<string | null>(null);
  const [latestSnapshot, setLatestSnapshot] =
    useState<LandmarkExtractionSnapshot | null>(null);
  const [metrics, setMetrics] = useState<LandmarkStreamMetrics>({
    ...initialMetrics,
    transportMode,
  });
  const [isStreamingEnabled, setIsStreamingEnabled] = useState(true);
  const [connectNonce, setConnectNonce] = useState(0);

  const wsRef = useRef<WebSocket | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const inFlightSinceRef = useRef<number | null>(null);
  const isEncodingRef = useRef(false);
  const lastCaptureAtRef = useRef(0);
  const frameCounterRef = useRef(0);
  const processedTimestampsRef = useRef<number[]>([]);
  const scheduleCaptureRef = useRef<(() => void) | null>(null);

  const closeSocket = useCallback((nextStatus: LandmarkSocketStatus) => {
    if (wsRef.current) {
      wsRef.current.onopen = null;
      wsRef.current.onmessage = null;
      wsRef.current.onerror = null;
      wsRef.current.onclose = null;
      wsRef.current.close();
      wsRef.current = null;
    }
    inFlightSinceRef.current = null;
    isEncodingRef.current = false;
    setMediapipeReady(false);
    setSocketStatus(nextStatus);
  }, []);

  const connect = useCallback(() => {
    setIsStreamingEnabled(true);
    setSocketError(null);
    setProcessingError(null);
    setConnectNonce((n) => n + 1);
  }, []);

  const disconnect = useCallback(() => {
    setIsStreamingEnabled(false);
    setSocketError(null);
    setProcessingError(null);
    closeSocket('disconnected');
  }, [closeSocket]);

  // Manage WebSocket connection lifecycle whenever camera is active & streaming is enabled.
  useEffect(() => {
    if (!isCameraActive || !isStreamingEnabled) {
      if (wsRef.current) {
        wsRef.current.onopen = null;
        wsRef.current.onmessage = null;
        wsRef.current.onerror = null;
        wsRef.current.onclose = null;
        wsRef.current.close();
        wsRef.current = null;
      }
      inFlightSinceRef.current = null;
      isEncodingRef.current = false;
      return;
    }

    let cancelled = false;
    let openedOnce = false;

    const socket = new WebSocket(wsUrl);
    socket.binaryType = 'arraybuffer';
    wsRef.current = socket;

    const openTimer = window.setTimeout(() => {
      if (!cancelled) {
        setSocketStatus('connecting');
        setSocketError(null);
        setProcessingError(null);
      }
    }, 0);

    socket.onopen = () => {
      if (cancelled) return;
      openedOnce = true;
      setSocketStatus('connected');
      setSocketError(null);
      socket.send(
        JSON.stringify({
          type: 'ping',
          client_timestamp_ms: Date.now(),
        })
      );
    };

    socket.onmessage = (event) => {
      if (cancelled) return;
      inFlightSinceRef.current = null;

      try {
        const parsed = JSON.parse(event.data as string) as ServerMessage;

        if (parsed.type === 'ready') {
          setMediapipeReady(Boolean(parsed.mediapipe_ready));
          scheduleCaptureRef.current?.();
          return;
        }

        if (parsed.type === 'pong') {
          if (typeof parsed.client_timestamp_ms === 'number') {
            const rtt = Math.max(0, Date.now() - parsed.client_timestamp_ms);
            setMetrics((prev) => ({ ...prev, roundTripLatencyMs: rtt }));
          }
          scheduleCaptureRef.current?.();
          return;
        }

        if (parsed.type === 'error') {
          setProcessingError(parsed.error || 'Landmark processing failed.');
          scheduleCaptureRef.current?.();
          return;
        }

        if (parsed.type === 'landmarks') {
          const now = Date.now();
          const rtt =
            typeof parsed.client_timestamp_ms === 'number'
              ? Math.max(0, now - parsed.client_timestamp_ms)
              : null;

          const recent = processedTimestampsRef.current.filter(
            (ts) => now - ts <= 1000
          );
          recent.push(now);
          processedTimestampsRef.current = recent;

          const counts = parsed.landmarks.counts;
          const anyDetected =
            counts.pose > 0 ||
            counts.face > 0 ||
            counts.left_hand > 0 ||
            counts.right_hand > 0 ||
            (counts.unknown_hands ?? 0) > 0;
          const derivedProcessingStatus: LandmarkProcessingStatus =
            parsed.processing_status ??
            (anyDetected ? 'landmarks_detected' : 'no_landmarks_detected');

          setProcessingError(null);
          setLatestSnapshot({
            frameId: parsed.frame_id ?? null,
            frameSeq: parsed.frame_seq ?? null,
            processingStatus: derivedProcessingStatus,
            serverTimestampMs: parsed.server_timestamp_ms,
            processingMs: parsed.processing_ms,
            decodeMs: parsed.decode_ms ?? null,
            inferenceMs: parsed.inference_ms ?? null,
            queueWaitMs: parsed.queue_wait_ms ?? null,
            droppedFrames: parsed.dropped_frames ?? 0,
            roundTripLatencyMs: rtt,
            imageWidth: parsed.image_width,
            imageHeight: parsed.image_height,
            counts,
            diagnostics: parsed.diagnostics ?? null,
            landmarks: {
              pose: parsed.landmarks.pose,
              face: parsed.landmarks.face,
              left_hand: parsed.landmarks.left_hand,
              right_hand: parsed.landmarks.right_hand,
              unknown_hands: parsed.landmarks.unknown_hands ?? [],
            },
          });

          setMetrics((prev) => ({
            ...prev,
            framesProcessed: prev.framesProcessed + 1,
            fps: recent.length,
            lastProcessingMs: parsed.processing_ms,
            lastDecodeMs: parsed.decode_ms ?? prev.lastDecodeMs ?? null,
            lastInferenceMs: parsed.inference_ms ?? prev.lastInferenceMs ?? null,
            lastQueueWaitMs: parsed.queue_wait_ms ?? prev.lastQueueWaitMs ?? null,
            droppedFrames: parsed.dropped_frames ?? prev.droppedFrames ?? 0,
            roundTripLatencyMs: rtt ?? prev.roundTripLatencyMs,
            transportMode,
            captureResolution: `${parsed.image_width}x${parsed.image_height}`,
          }));

          // Trigger the next frame immediately instead of waiting on a 100ms timer boundary.
          scheduleCaptureRef.current?.();
        }
      } catch {
        setProcessingError('Received malformed landmark response from server.');
        scheduleCaptureRef.current?.();
      }
    };

    socket.onerror = () => {
      if (cancelled) return;
      setMediapipeReady(false);
      setSocketStatus('unavailable');
      setSocketError(
        `Landmark backend unavailable at ${wsUrl}. Local camera preview remains active.`
      );
    };

    socket.onclose = (closeEvent) => {
      if (cancelled) return;
      wsRef.current = null;
      inFlightSinceRef.current = null;
      isEncodingRef.current = false;
      setMediapipeReady(false);

      if (!openedOnce || closeEvent.code === 1011 || closeEvent.code === 1006) {
        setSocketStatus('unavailable');
        setSocketError(
          `Landmark backend unavailable at ${wsUrl}. Local camera preview remains active.`
        );
      } else {
        setSocketStatus('disconnected');
      }
    };

    return () => {
      cancelled = true;
      window.clearTimeout(openTimer);
      socket.onopen = null;
      socket.onmessage = null;
      socket.onerror = null;
      socket.onclose = null;
      if (
        socket.readyState === WebSocket.OPEN ||
        socket.readyState === WebSocket.CONNECTING
      ) {
        socket.close();
      }
      if (wsRef.current === socket) {
        wsRef.current = null;
      }
    };
  }, [isCameraActive, isStreamingEnabled, wsUrl, connectNonce, transportMode]);

  // Adaptive, non-blocking binary JPEG capture scheduler independent of <video> preview.
  useEffect(() => {
    if (!isCameraActive || !isStreamingEnabled || socketStatus !== 'connected') {
      scheduleCaptureRef.current = null;
      return;
    }

    let cancelled = false;
    let captureTimerId: number | null = null;
    let delayTimerId: number | null = null;

    const tryCaptureAndSend = () => {
      if (cancelled) return;
      const video = videoRef.current;
      const socket = wsRef.current;

      if (
        !video ||
        !socket ||
        socket.readyState !== WebSocket.OPEN ||
        video.readyState < 2 ||
        video.videoWidth === 0 ||
        video.videoHeight === 0 ||
        isEncodingRef.current
      ) {
        return;
      }

      const now = Date.now();
      if (
        inFlightSinceRef.current !== null &&
        now - inFlightSinceRef.current < MAX_IN_FLIGHT_MS
      ) {
        return;
      }

      const elapsedSinceLast = now - lastCaptureAtRef.current;
      if (elapsedSinceLast < MIN_CAPTURE_INTERVAL_MS) {
        const waitMs = MIN_CAPTURE_INTERVAL_MS - elapsedSinceLast;
        if (delayTimerId === null) {
          delayTimerId = window.setTimeout(() => {
            delayTimerId = null;
            scheduleCapture();
          }, waitMs);
        }
        return;
      }

      if (!canvasRef.current) {
        canvasRef.current = document.createElement('canvas');
      }
      const canvas = canvasRef.current;
      const targetWidth = Math.min(captureWidth, video.videoWidth);
      const aspectRatio = video.videoHeight / video.videoWidth;
      canvas.width = targetWidth;
      canvas.height = Math.max(1, Math.round(targetWidth * aspectRatio));

      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

      frameCounterRef.current += 1;
      const frameSeq = frameCounterRef.current;
      const frameId = `f-${frameSeq}`;
      const captureTs = Date.now();
      lastCaptureAtRef.current = captureTs;

      if (transportMode === 'base64') {
        const imageDataUrl = canvas.toDataURL('image/jpeg', jpegQuality);
        inFlightSinceRef.current = captureTs;
        socket.send(
          JSON.stringify({
            type: 'frame',
            frame_id: frameId,
            client_timestamp_ms: captureTs,
            image: imageDataUrl,
          })
        );
        setMetrics((prev) => ({
          ...prev,
          framesSent: prev.framesSent + 1,
          transportMode: 'base64',
        }));
        return;
      }

      isEncodingRef.current = true;
      canvas.toBlob(
        (blob) => {
          if (cancelled) {
            isEncodingRef.current = false;
            return;
          }
          if (!blob) {
            isEncodingRef.current = false;
            return;
          }
          void blob
            .arrayBuffer()
            .then((buffer) => {
              isEncodingRef.current = false;
              const activeSocket = wsRef.current;
              if (
                cancelled ||
                !activeSocket ||
                activeSocket.readyState !== WebSocket.OPEN
              ) {
                return;
              }
              const packet = buildBinaryFramePacket(frameSeq, captureTs, buffer);
              inFlightSinceRef.current = captureTs;
              activeSocket.send(packet);
              setMetrics((prev) => ({
                ...prev,
                framesSent: prev.framesSent + 1,
                transportMode: 'binary',
              }));
            })
            .catch(() => {
              isEncodingRef.current = false;
            });
        },
        'image/jpeg',
        jpegQuality
      );
    };

    const scheduleCapture = () => {
      if (cancelled || captureTimerId !== null) return;
      captureTimerId = window.setTimeout(() => {
        captureTimerId = null;
        tryCaptureAndSend();
      }, 0);
    };

    scheduleCaptureRef.current = scheduleCapture;
    scheduleCapture();

    // Watchdog interval recovers capture if an in-flight response exceeds MAX_IN_FLIGHT_MS
    // or if video metadata becomes ready after WebSocket open.
    const watchdogId = window.setInterval(() => {
      scheduleCapture();
    }, 200);

    return () => {
      cancelled = true;
      scheduleCaptureRef.current = null;
      if (captureTimerId !== null) {
        window.clearTimeout(captureTimerId);
      }
      if (delayTimerId !== null) {
        window.clearTimeout(delayTimerId);
      }
      window.clearInterval(watchdogId);
      inFlightSinceRef.current = null;
      isEncodingRef.current = false;
    };
  }, [
    isCameraActive,
    isStreamingEnabled,
    socketStatus,
    videoRef,
    captureWidth,
    jpegQuality,
    transportMode,
  ]);

  const effectiveSocketStatus: LandmarkSocketStatus = !isCameraActive
    ? 'disconnected'
    : !isStreamingEnabled
    ? 'disconnected'
    : socketStatus;

  return {
    wsUrl,
    socketStatus: effectiveSocketStatus,
    mediapipeReady,
    socketError: isCameraActive && isStreamingEnabled ? socketError : null,
    processingError:
      isCameraActive && isStreamingEnabled ? processingError : null,
    latestSnapshot: isCameraActive ? latestSnapshot : null,
    metrics,
    isStreamingEnabled,
    connect,
    disconnect,
  };
}
