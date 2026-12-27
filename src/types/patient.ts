export type CameraPermissionState =
  | 'idle'
  | 'requesting'
  | 'granted'
  | 'denied'
  | 'unsupported'
  | 'error';

export type SessionConnectionState =
  | 'not_connected'
  | 'connecting'
  | 'connected'
  | 'error';

export type RecognitionStatusState =
  | 'not_connected'
  | 'standby'
  | 'active'
  | 'listening'
  | 'disabled'
  | 'connecting'
  | 'initializing'
  | 'waiting_for_hands'
  | 'collecting_frames'
  | 'processing_sequence'
  | 'sign_detected'
  | 'low_confidence'
  | 'no_recognized_sign'
  | 'model_unavailable'
  | 'backend_unavailable'
  | 'error';

export type LandmarkSocketStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'unavailable'
  | 'error';

export interface LandmarkPoint {
  x: number;
  y: number;
  z: number;
  visibility?: number | null;
}

export interface LandmarkCounts {
  pose: number;
  face: number;
  left_hand: number;
  right_hand: number;
  unknown_hands?: number;
}

export type LandmarkProcessingStatus =
  | 'idle'
  | 'landmarks_detected'
  | 'no_landmarks_detected';

export type HandDiagnosticReason =
  | 'detected'
  | 'uncertain_handedness'
  | 'no_person_detected'
  | 'wrist_out_of_frame'
  | 'low_wrist_visibility'
  | 'not_detected_in_roi';

export interface HandDiagnostic {
  detected: boolean;
  handedness: 'left' | 'right' | 'unknown';
  source: 'holistic' | 'hands_fallback' | 'none';
  detection_confidence: number | null;
  handedness_confidence: number | null;
  pose_wrist_visibility: number | null;
  wrist_in_frame: boolean | null;
  reason: HandDiagnosticReason;
}

export interface ExtractionDiagnostics {
  color_space: 'RGB';
  hands_fallback_used: boolean;
  min_detection_confidence: number;
  min_tracking_confidence: number;
  min_handedness_confidence: number;
  left_hand: HandDiagnostic;
  right_hand: HandDiagnostic;
  unknown_hands: HandDiagnostic[];
}

export interface LandmarkExtractionSnapshot {
  frameId: string | null;
  frameSeq?: number | null;
  processingStatus: LandmarkProcessingStatus;
  serverTimestampMs: number;
  processingMs: number;
  decodeMs?: number | null;
  inferenceMs?: number | null;
  queueWaitMs?: number | null;
  droppedFrames?: number;
  roundTripLatencyMs: number | null;
  imageWidth: number;
  imageHeight: number;
  counts: LandmarkCounts;
  diagnostics: ExtractionDiagnostics | null;
  landmarks: {
    pose: LandmarkPoint[];
    face: LandmarkPoint[];
    left_hand: LandmarkPoint[];
    right_hand: LandmarkPoint[];
    unknown_hands: LandmarkPoint[][];
  };
}

export interface LandmarkStreamMetrics {
  framesSent: number;
  framesProcessed: number;
  fps: number;
  lastProcessingMs: number | null;
  lastDecodeMs?: number | null;
  lastInferenceMs?: number | null;
  lastQueueWaitMs?: number | null;
  droppedFrames?: number;
  roundTripLatencyMs: number | null;
  transportMode?: 'binary' | 'base64';
  captureResolution?: string | null;
}

export interface ConfirmedClinicalMessage {
  id: string;
  text: string;
  confirmedAt: string;
  transmitted: boolean;
}

export interface ConsultationSummary {
  id: string;
  status: string | null;
  createdAt: string | null;
  raw: Record<string, unknown>;
}
