import {
  Activity,
  Clock,
  Eye,
  Hand,
  PlugZap,
  RefreshCw,
  ScanFace,
  Unplug,
} from 'lucide-react';
import type {
  HandDiagnostic,
  HandDiagnosticReason,
  LandmarkExtractionSnapshot,
  LandmarkSocketStatus,
  LandmarkStreamMetrics,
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
  StatusIndicator,
} from '../ui';

export interface LandmarkStatusPanelProps {
  wsUrl: string;
  isCameraActive: boolean;
  socketStatus: LandmarkSocketStatus;
  mediapipeReady: boolean;
  socketError: string | null;
  processingError: string | null;
  latestSnapshot: LandmarkExtractionSnapshot | null;
  metrics: LandmarkStreamMetrics;
  showOverlay: boolean;
  onToggleOverlay: () => void;
  onConnect: () => void;
  onDisconnect: () => void;
}

function getSocketBadge(
  status: LandmarkSocketStatus,
  isCameraActive: boolean
): { label: string; level: StatusLevel } {
  if (!isCameraActive) {
    return { label: 'Awaiting Camera', level: 'inactive' };
  }
  switch (status) {
    case 'connected':
      return { label: 'Connected (Live)', level: 'active' };
    case 'connecting':
      return { label: 'Connecting...', level: 'pending' };
    case 'unavailable':
      return { label: 'Backend Unavailable', level: 'warning' };
    case 'error':
      return { label: 'Socket Error', level: 'error' };
    default:
      return { label: 'Disconnected', level: 'inactive' };
  }
}

function formatServerTime(timestampMs: number | undefined): string {
  if (!timestampMs) return '—';
  return new Date(timestampMs).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

function formatHandReason(reason: HandDiagnosticReason): string {
  switch (reason) {
    case 'detected':
      return 'Hand landmarks locked';
    case 'uncertain_handedness':
      return 'Hand detected with uncertain handedness — classified as unknown';
    case 'wrist_out_of_frame':
      return 'Wrist outside camera frame — raise hand higher';
    case 'low_wrist_visibility':
      return 'Low wrist visibility — reduce occlusion';
    case 'not_detected_in_roi':
      return 'Wrist visible, hand not locked — spread fingers or improve lighting';
    default:
      return 'No person detected in frame';
  }
}

function formatHandSource(source: HandDiagnostic['source']): string {
  if (source === 'holistic') return 'Holistic';
  if (source === 'hands_fallback') return 'Hands Fallback';
  return 'Not Detected';
}

/**
 * Displays real-time MediaPipe landmark extraction status, WebSocket health,
 * latency measurements, and detected anatomical point counts.
 */
export function LandmarkStatusPanel({
  wsUrl,
  isCameraActive,
  socketStatus,
  mediapipeReady,
  socketError,
  processingError,
  latestSnapshot,
  metrics,
  showOverlay,
  onToggleOverlay,
  onConnect,
  onDisconnect,
}: LandmarkStatusPanelProps) {
  const socketBadge = getSocketBadge(socketStatus, isCameraActive);
  const counts = latestSnapshot?.counts ?? {
    pose: 0,
    face: 0,
    left_hand: 0,
    right_hand: 0,
  };

  return (
    <Card padding="lg" className="bg-white">
      <CardHeader className="sm:flex-row sm:items-start sm:justify-between">
        <div>
          <div className="flex flex-wrap items-center gap-2.5">
            <CardTitle>Live Landmark Extraction</CardTitle>
            <Badge
              variant={
                socketStatus === 'connected' && isCameraActive
                  ? 'success'
                  : socketStatus === 'unavailable'
                  ? 'warning'
                  : 'neutral'
              }
            >
              {socketBadge.label}
            </Badge>
          </div>
          <CardDescription className="mt-1">
            Streams camera frames to MediaPipe Holistic (<code className="font-mono text-xs">{wsUrl}</code>) for real-time hand, pose, and facial keypoints.
          </CardDescription>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={onToggleOverlay}
            aria-pressed={showOverlay}
            leftIcon={<Eye className="h-4 w-4" aria-hidden="true" />}
          >
            {showOverlay ? 'Overlay On' : 'Overlay Off'}
          </Button>

          {isCameraActive && socketStatus === 'connected' ? (
            <Button
              variant="outline"
              size="sm"
              onClick={onDisconnect}
              leftIcon={<Unplug className="h-4 w-4" aria-hidden="true" />}
            >
              Pause Stream
            </Button>
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={onConnect}
              disabled={!isCameraActive}
              leftIcon={
                socketStatus === 'unavailable' ? (
                  <RefreshCw className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <PlugZap className="h-4 w-4" aria-hidden="true" />
                )
              }
            >
              {socketStatus === 'unavailable' ? 'Reconnect' : 'Connect'}
            </Button>
          )}
        </div>
      </CardHeader>

      <div className="grid gap-3 sm:grid-cols-3">
        <StatusIndicator
          label="Landmark WebSocket"
          value={socketBadge.label}
          status={socketBadge.level}
          icon={<Activity className="h-4 w-4" />}
        />
        <StatusIndicator
          label="Processing Status"
          value={
            !isCameraActive
              ? 'Standby (Enable Camera)'
              : socketStatus !== 'connected'
              ? 'Not Connected'
              : processingError
              ? 'Frame Processing Error'
              : !mediapipeReady
              ? 'Initializing MediaPipe...'
              : latestSnapshot?.processingStatus === 'landmarks_detected'
              ? 'Landmarks Detected'
              : latestSnapshot?.processingStatus === 'no_landmarks_detected'
              ? 'Processed (No Landmarks in Frame)'
              : 'Ready for Frames'
          }
          status={
            processingError
              ? 'error'
              : isCameraActive &&
                socketStatus === 'connected' &&
                mediapipeReady
              ? latestSnapshot?.processingStatus === 'landmarks_detected'
                ? 'active'
                : 'ready'
              : 'inactive'
          }
          icon={<ScanFace className="h-4 w-4" />}
        />
        <StatusIndicator
          label="Round-Trip Latency"
          value={
            metrics.roundTripLatencyMs !== null
              ? `${metrics.roundTripLatencyMs} ms (${metrics.fps} FPS)`
              : '—'
          }
          status={
            metrics.roundTripLatencyMs !== null ? 'ready' : 'inactive'
          }
          icon={<Clock className="h-4 w-4" />}
        />
      </div>

      {socketError && (
        <Alert
          variant="warning"
          title="Landmark Backend Unavailable"
          className="mt-4"
        >
          {socketError}
        </Alert>
      )}

      {processingError && (
        <Alert
          variant="error"
          title="Landmark Processing Error"
          className="mt-4"
        >
          {processingError}
        </Alert>
      )}

      {/* Patient-friendly guidance banner */}
      <div className="mt-4 rounded-xl border border-teal-200 bg-teal-50/40 px-4 py-3 text-xs text-navy-800">
        {!isCameraActive ? (
          <p className="font-medium">
            Turn on your camera above, then place your head, shoulders, and signing hand(s) inside the frame.
          </p>
        ) : counts.left_hand > 0 || counts.right_hand > 0 ? (
          <p className="font-semibold text-teal-800">
            Hand landmarks visible ({counts.left_hand > 0 ? 'Left' : ''}{counts.left_hand > 0 && counts.right_hand > 0 ? ' + ' : ''}{counts.right_hand > 0 ? 'Right' : ''}). Keep steady lighting and clear hand posture.
          </p>
        ) : (
          <p className="font-medium text-amber-800">
            Place your hand clearly inside the camera frame with shoulders visible for accurate ISL tracking.
          </p>
        )}
      </div>

      {/* Collapsible Developer Telemetry Drawer */}
      <details className="mt-4 rounded-xl border border-border-subtle bg-surface-canvas/50 p-3">
        <summary className="cursor-pointer text-xs font-semibold text-navy-800 select-none">
          Developer Telemetry &amp; MediaPipe Diagnostics (Pose {counts.pose}/33, Face {counts.face}, L {counts.left_hand}/21, R {counts.right_hand}/21)
        </summary>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-2xl border border-border-subtle bg-surface-canvas p-3.5">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <Hand className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
            Left Hand
          </span>
          <p className="mt-1 font-mono text-lg font-bold text-navy-900">
            {counts.left_hand}
            <span className="ml-1 text-xs font-normal text-slate-500">/ 21</span>
          </p>
        </div>

        <div className="rounded-2xl border border-border-subtle bg-surface-canvas p-3.5">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            <Hand className="h-3.5 w-3.5 text-teal-700" aria-hidden="true" />
            Right Hand
          </span>
          <p className="mt-1 font-mono text-lg font-bold text-navy-900">
            {counts.right_hand}
            <span className="ml-1 text-xs font-normal text-slate-500">/ 21</span>
          </p>
        </div>

        <div className="rounded-2xl border border-border-subtle bg-surface-canvas p-3.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Pose Keypoints
          </span>
          <p className="mt-1 font-mono text-lg font-bold text-navy-900">
            {counts.pose}
            <span className="ml-1 text-xs font-normal text-slate-500">/ 33</span>
          </p>
        </div>

        <div className="rounded-2xl border border-border-subtle bg-surface-canvas p-3.5">
          <span className="block text-[11px] font-semibold uppercase tracking-wider text-slate-500">
            Face Mesh
          </span>
          <p className="mt-1 font-mono text-lg font-bold text-navy-900">
            {counts.face}
            <span className="ml-1 text-xs font-normal text-slate-500">
              / 468
            </span>
          </p>
        </div>
      </div>

      {/* Left & Right Hand Visibility & Detection Confidence Diagnostics */}
      {latestSnapshot?.diagnostics && (
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          {(
            [
              {
                title: 'Left Hand Diagnostics',
                diag: latestSnapshot.diagnostics.left_hand,
              },
              {
                title: 'Right Hand Diagnostics',
                diag: latestSnapshot.diagnostics.right_hand,
              },
            ] as const
          ).map(({ title, diag }) => (
            <div
              key={title}
              className="rounded-2xl border border-border-subtle bg-surface-canvas/70 p-3.5 text-xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-semibold text-navy-900">{title}</span>
                <div className="flex items-center gap-1.5">
                  <Badge variant={diag.detected ? 'success' : 'neutral'}>
                    {diag.detected ? 'Detected' : 'Not Detected'}
                  </Badge>
                  <Badge variant="navy">{formatHandSource(diag.source)}</Badge>
                </div>
              </div>
              <p className="mt-1.5 text-slate-600">
                {formatHandReason(diag.reason)}
              </p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-slate-500">
                <span>
                  Wrist vis:{' '}
                  <strong className="text-navy-900">
                    {diag.pose_wrist_visibility !== null
                      ? diag.pose_wrist_visibility.toFixed(2)
                      : '—'}
                  </strong>
                </span>
                <span>
                  In frame:{' '}
                  <strong className="text-navy-900">
                    {diag.wrist_in_frame === null
                      ? '—'
                      : diag.wrist_in_frame
                      ? 'Yes'
                      : 'No'}
                  </strong>
                </span>
                <span>
                  Handedness conf:{' '}
                  <strong className="text-navy-900">
                    {(diag.handedness_confidence ?? diag.detection_confidence) !==
                    null
                      ? (
                          diag.handedness_confidence ??
                          diag.detection_confidence ??
                          0
                        ).toFixed(2)
                      : '—'}
                  </strong>
                </span>
              </div>
            </div>
          ))}
        </div>
      )}

      {latestSnapshot?.diagnostics &&
        latestSnapshot.diagnostics.unknown_hands.length > 0 && (
          <Alert
            variant="warning"
            title={`Unknown Handedness Detected (${latestSnapshot.diagnostics.unknown_hands.length})`}
            className="mt-3"
          >
            {latestSnapshot.diagnostics.unknown_hands
              .map(
                (item, idx) =>
                  `Hand #${idx + 1}: 21 landmarks (confidence ${
                    item.handedness_confidence !== null
                      ? item.handedness_confidence.toFixed(2)
                      : 'unavailable'
                  })`
              )
              .join(' · ')}{' '}
            — returned as unknown instead of guessing Left or Right.
          </Alert>
        )}

      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-3 text-xs text-slate-500">
        <span>
          Frame:{' '}
          <strong className="font-mono text-navy-900">
            {latestSnapshot
              ? `${latestSnapshot.imageWidth}×${latestSnapshot.imageHeight} ${latestSnapshot.diagnostics?.color_space ?? 'RGB'}`
              : '—'}
          </strong>{' '}
          · Server:{' '}
          <strong className="font-mono text-navy-900">
            {metrics.lastProcessingMs !== null
              ? `${metrics.lastProcessingMs} ms`
              : '—'}
          </strong>{' '}
          · Transport:{' '}
          <strong className="font-mono text-navy-900">
            {metrics.transportMode === 'base64' ? 'Base64' : 'Binary JPEG'}
          </strong>{' '}
          · Frames:{' '}
          <strong className="font-mono text-navy-900">
            {metrics.framesProcessed}
          </strong>
          {typeof metrics.droppedFrames === 'number' &&
          metrics.droppedFrames > 0 ? (
            <>
              {' '}
              · Dropped:{' '}
              <strong className="font-mono text-navy-900">
                {metrics.droppedFrames}
              </strong>
            </>
          ) : null}
        </span>
        <span>
          Last timestamp:{' '}
          <strong className="font-mono text-navy-900">
            {formatServerTime(latestSnapshot?.serverTimestampMs)}
          </strong>
        </span>
      </div>
      </details>
    </Card>
  );
}
