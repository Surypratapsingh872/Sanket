import { useEffect, useRef } from 'react';
import {
  BrainCircuit,
  Camera,
  CameraOff,
  Radio,
  RefreshCw,
  Video,
  VideoOff,
} from 'lucide-react';
import type {
  CameraPermissionState,
  LandmarkExtractionSnapshot,
  LandmarkPoint,
  LandmarkSocketStatus,
  RecognitionStatusState,
  StatusLevel,
} from '../../types';
import {
  Alert,
  Badge,
  Button,
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
  Spinner,
  StatusIndicator,
} from '../ui';

const HAND_CONNECTIONS: Array<[number, number]> = [
  [0, 1], [1, 2], [2, 3], [3, 4],
  [0, 5], [5, 6], [6, 7], [7, 8],
  [5, 9], [9, 10], [10, 11], [11, 12],
  [9, 13], [13, 14], [14, 15], [15, 16],
  [13, 17], [17, 18], [18, 19], [19, 20],
  [0, 17],
];

const POSE_UPPER_CONNECTIONS: Array<[number, number]> = [
  [11, 12],
  [11, 13],
  [13, 15],
  [12, 14],
  [14, 16],
  [11, 23],
  [12, 24],
  [23, 24],
];

function drawConnections(
  ctx: CanvasRenderingContext2D,
  points: LandmarkPoint[],
  connections: Array<[number, number]>,
  width: number,
  height: number,
  strokeStyle: string
) {
  if (points.length === 0) return;
  ctx.strokeStyle = strokeStyle;
  ctx.lineWidth = 2;
  for (const [startIdx, endIdx] of connections) {
    const start = points[startIdx];
    const end = points[endIdx];
    if (!start || !end) continue;
    ctx.beginPath();
    ctx.moveTo(start.x * width, start.y * height);
    ctx.lineTo(end.x * width, end.y * height);
    ctx.stroke();
  }
}

function drawPoints(
  ctx: CanvasRenderingContext2D,
  points: LandmarkPoint[],
  width: number,
  height: number,
  fillStyle: string,
  radius: number
) {
  if (points.length === 0) return;
  ctx.fillStyle = fillStyle;
  for (const pt of points) {
    ctx.beginPath();
    ctx.arc(pt.x * width, pt.y * height, radius, 0, Math.PI * 2);
    ctx.fill();
  }
}

export interface PatientCameraPreviewProps {
  videoRef: React.RefObject<HTMLVideoElement | null>;
  permissionState: CameraPermissionState;
  errorMessage: string | null;
  deviceLabel: string | null;
  socketStatus: LandmarkSocketStatus;
  recognitionState: RecognitionStatusState;
  latestSnapshot?: LandmarkExtractionSnapshot | null;
  showLandmarkOverlay?: boolean;
  onStartCamera: () => Promise<void>;
  onStopCamera: () => void;
}

function getCameraStatusBadge(state: CameraPermissionState): {
  label: string;
  level: StatusLevel;
} {
  switch (state) {
    case 'granted':
      return { label: 'Granted (Live)', level: 'active' };
    case 'requesting':
      return { label: 'Requesting Access', level: 'pending' };
    case 'denied':
      return { label: 'Permission Denied', level: 'error' };
    case 'unsupported':
      return { label: 'Not Supported', level: 'warning' };
    case 'error':
      return { label: 'Device Error', level: 'error' };
    default:
      return { label: 'Not Requested', level: 'inactive' };
  }
}

function getSocketStatusBadge(
  state: LandmarkSocketStatus,
  isLive: boolean
): {
  label: string;
  level: StatusLevel;
} {
  if (!isLive) {
    return { label: 'Standby (Camera Off)', level: 'inactive' };
  }
  switch (state) {
    case 'connected':
      return { label: 'Landmark Stream Live', level: 'active' };
    case 'connecting':
      return { label: 'Connecting...', level: 'pending' };
    case 'unavailable':
      return { label: 'Landmark Stream Unreachable', level: 'warning' };
    case 'error':
      return { label: 'Stream Error', level: 'error' };
    default:
      return { label: 'Disconnected', level: 'inactive' };
  }
}

function getRecognitionStatusBadge(state: RecognitionStatusState): {
  label: string;
  level: StatusLevel;
} {
  switch (state) {
    case 'active':
    case 'listening':
    case 'sign_detected':
      return { label: 'Sign Recognized (ISLiM)', level: 'active' };
    case 'collecting_frames':
    case 'processing_sequence':
      return { label: 'Collecting Sign Sequence...', level: 'pending' };
    case 'waiting_for_hands':
      return { label: 'Waiting for Hand Framing', level: 'ready' };
    case 'low_confidence':
    case 'no_recognized_sign':
      return { label: 'Review Sign Input', level: 'warning' };
    case 'initializing':
    case 'connecting':
      return { label: 'Initializing ISLiM...', level: 'pending' };
    case 'standby':
    case 'disabled':
      return { label: 'Recognition Off (Enable Below)', level: 'inactive' };
    case 'model_unavailable':
    case 'backend_unavailable':
      return { label: 'Recognition Backend Unavailable', level: 'warning' };
    case 'error':
      return { label: 'Engine Error', level: 'error' };
    default:
      return { label: 'Recognition Standby', level: 'inactive' };
  }
}

/**
 * Live webcam preview panel using browser getUserMedia with real-time
 * MediaPipe landmark canvas overlay and status indicators.
 */
export function PatientCameraPreview({
  videoRef,
  permissionState,
  errorMessage,
  deviceLabel,
  socketStatus,
  recognitionState,
  latestSnapshot = null,
  showLandmarkOverlay = true,
  onStartCamera,
  onStopCamera,
}: PatientCameraPreviewProps) {
  const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);

  const isLive = permissionState === 'granted';
  const isRequesting = permissionState === 'requesting';

  const cameraIndicator = getCameraStatusBadge(permissionState);
  const socketIndicator = getSocketStatusBadge(socketStatus, isLive);
  const recognitionIndicator = getRecognitionStatusBadge(recognitionState);

  useEffect(() => {
    const canvas = overlayCanvasRef.current;
    if (!canvas) return;

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const width = canvas.width;
    const height = canvas.height;
    ctx.clearRect(0, 0, width, height);

    if (!isLive || !showLandmarkOverlay || !latestSnapshot) {
      return;
    }

    const { pose, left_hand, right_hand, unknown_hands, face } =
      latestSnapshot.landmarks;

    drawConnections(
      ctx,
      pose,
      POSE_UPPER_CONNECTIONS,
      width,
      height,
      'rgba(255, 255, 255, 0.7)'
    );
    drawPoints(ctx, pose.slice(0, 25), width, height, '#ffffff', 3);

    drawConnections(
      ctx,
      left_hand,
      HAND_CONNECTIONS,
      width,
      height,
      'rgba(20, 184, 166, 0.9)'
    );
    drawPoints(ctx, left_hand, width, height, '#14b8a6', 3.5);

    drawConnections(
      ctx,
      right_hand,
      HAND_CONNECTIONS,
      width,
      height,
      'rgba(56, 189, 248, 0.9)'
    );
    drawPoints(ctx, right_hand, width, height, '#38bdf8', 3.5);

    for (const unknownHand of unknown_hands) {
      drawConnections(
        ctx,
        unknownHand,
        HAND_CONNECTIONS,
        width,
        height,
        'rgba(245, 158, 11, 0.9)'
      );
      drawPoints(ctx, unknownHand, width, height, '#f59e0b', 3.5);
    }

    // Subtle face contour dots sampled sparsely to keep video unobstructed.
    if (face.length > 0) {
      const sampledFace = face.filter((_, idx) => idx % 8 === 0);
      drawPoints(ctx, sampledFace, width, height, 'rgba(204, 251, 241, 0.65)', 1.6);
    }
  }, [isLive, latestSnapshot, showLandmarkOverlay]);

  return (
    <Card padding="lg" className="flex flex-col bg-white">
      <CardHeader className="sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <CardTitle>ISL Camera Preview</CardTitle>
            <Badge variant={isLive ? 'success' : 'neutral'}>
              {isLive ? 'Live Camera Feed' : 'Camera Standby'}
            </Badge>
          </div>
          <CardDescription className="mt-1">
            Enable your webcam to preview Indian Sign Language framing and
            stream frames for real-time MediaPipe landmark extraction.
          </CardDescription>
        </div>
      </CardHeader>

      {/* Hardware, Connection, and Recognition Status Strip */}
      <div className="mb-5 grid gap-3 sm:grid-cols-3">
        <StatusIndicator
          label="Camera Permission"
          value={cameraIndicator.label}
          status={cameraIndicator.level}
          icon={
            isLive ? (
              <Camera className="h-4 w-4" />
            ) : (
              <CameraOff className="h-4 w-4" />
            )
          }
        />
        <StatusIndicator
          label="Landmark Connection"
          value={socketIndicator.label}
          status={socketIndicator.level}
          icon={<Radio className="h-4 w-4" />}
        />
        <StatusIndicator
          label="ISL Recognition"
          value={recognitionIndicator.label}
          status={recognitionIndicator.level}
          icon={<BrainCircuit className="h-4 w-4" />}
        />
      </div>

      {/* Video Viewport */}
      <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-border-subtle bg-navy-950">
        {isLive ? (
          <>
            <video
              ref={videoRef}
              autoPlay
              playsInline
              muted
              aria-label="Live patient webcam preview"
              className="h-full w-full -scale-x-100 object-cover"
            />
            <canvas
              ref={overlayCanvasRef}
              width={latestSnapshot?.imageWidth || 640}
              height={latestSnapshot?.imageHeight || 360}
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 h-full w-full -scale-x-100 object-cover"
            />
            {deviceLabel && (
              <div className="absolute bottom-3 left-3 inline-flex items-center gap-2 rounded-full bg-navy-950/80 px-3 py-1 text-xs font-medium text-white backdrop-blur-xs">
                <span
                  className="h-2 w-2 rounded-full bg-emerald-400"
                  aria-hidden="true"
                />
                <span className="max-w-[240px] truncate">{deviceLabel}</span>
              </div>
            )}
          </>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center p-6 text-center text-white">
            {isRequesting ? (
              <div className="rounded-2xl bg-white/10 px-6 py-4 backdrop-blur-xs">
                <Spinner
                  size="lg"
                  label="Requesting browser camera permission..."
                  className="text-white"
                />
              </div>
            ) : (
              <div className="max-w-sm space-y-3">
                <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-white/10 text-teal-400">
                  <VideoOff className="h-7 w-7" aria-hidden="true" />
                </div>
                <p className="text-base font-semibold">
                  {permissionState === 'denied'
                    ? 'Camera permission is blocked'
                    : permissionState === 'unsupported'
                    ? 'Camera unavailable in this environment'
                    : 'Camera preview is off'}
                </p>
                <p className="text-xs leading-relaxed text-slate-300">
                  {permissionState === 'denied'
                    ? 'Grant camera access in your browser settings to test your ISL framing.'
                    : 'Click Enable Camera below to open a local webcam preview.'}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Permission Denied / Hardware Error Banner */}
      {errorMessage && (
        <Alert
          variant={permissionState === 'unsupported' ? 'warning' : 'error'}
          title={
            permissionState === 'denied'
              ? 'Camera Permission Denied'
              : 'Camera Unavailable'
          }
          className="mt-4"
        >
          {errorMessage}
        </Alert>
      )}

      {/* Large Accessible Camera Controls */}
      <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          {!isLive ? (
            <Button
              variant="secondary"
              size="lg"
              onClick={() => void onStartCamera()}
              isLoading={isRequesting}
              disabled={permissionState === 'unsupported'}
              leftIcon={
                permissionState === 'denied' || permissionState === 'error' ? (
                  <RefreshCw className="h-5 w-5" aria-hidden="true" />
                ) : (
                  <Video className="h-5 w-5" aria-hidden="true" />
                )
              }
            >
              {permissionState === 'denied' || permissionState === 'error'
                ? 'Retry Camera'
                : 'Enable Camera'}
            </Button>
          ) : (
            <Button
              variant="outline"
              size="lg"
              onClick={onStopCamera}
              leftIcon={<VideoOff className="h-5 w-5" aria-hidden="true" />}
            >
              Stop Camera
            </Button>
          )}
        </div>

        <p className="text-xs text-slate-500">
          {isLive && socketStatus === 'connected'
            ? 'Streaming frames to MediaPipe Holistic (recognition engine not connected).'
            : 'Camera preview stays active locally even when landmark backend is offline.'}
        </p>
      </div>
    </Card>
  );
}
