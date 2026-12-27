export type {
  AuthStatus,
  LoginInput,
  PatientSignUpInput,
  PatientSignUpResult,
  Profile,
  UserRole,
  VerifiedLoginResult,
} from './auth';

export type {
  CameraPermissionState,
  ConfirmedClinicalMessage,
  ConsultationSummary,
  ExtractionDiagnostics,
  HandDiagnostic,
  HandDiagnosticReason,
  LandmarkCounts,
  LandmarkExtractionSnapshot,
  LandmarkPoint,
  LandmarkProcessingStatus,
  LandmarkSocketStatus,
  LandmarkStreamMetrics,
  RecognitionStatusState,
  SessionConnectionState,
} from './patient';

export type StatusLevel =
  | 'ready'
  | 'active'
  | 'inactive'
  | 'warning'
  | 'error'
  | 'pending';

export type BadgeVariant =
  | 'navy'
  | 'teal'
  | 'success'
  | 'warning'
  | 'error'
  | 'neutral';

export type ButtonVariant =
  | 'primary'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'danger';

export type ButtonSize = 'sm' | 'md' | 'lg';
