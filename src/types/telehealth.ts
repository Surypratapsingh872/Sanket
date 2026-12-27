export interface PatientHealthProfileData {
  date_of_birth: string | null
  gender?: string | null
  blood_group?: string | null
  height_cm?: number | null
  weight_kg?: number | null
  has_avatar?: boolean
  phone: string | null
  address: string | null
  accessibility_preferences: {
    isl_preferred?: boolean
    captions?: boolean
    high_contrast?: boolean
    large_text?: boolean
  }
  emergency_contact_name: string | null
  emergency_contact_phone: string | null
  medical_history: string | null
  allergies: string | null
  existing_conditions: string | null
  current_medications: string | null
  consent_to_share_records: boolean
}

export interface DoctorProfileData {
  phone?: string | null
  has_avatar?: boolean
  specialization: string
  registration_number: string | null
  qualification: string | null
  years_experience: number
  bio: string | null
  languages_spoken: string[]
  consultation_modes?: string[]
  consultation_fee_inr: number | null
  is_verified: boolean
  verification_status?:
    | 'registered'
    | 'verification_pending'
    | 'under_review'
    | 'approved'
    | 'verified'
    | 'rejected'
    | 'suspended'
  account_status?: 'active' | 'inactive' | 'suspended'
  availability_status?: 'online' | 'offline' | 'available' | 'busy' | 'in_call' | 'away'
  is_online?: boolean
  last_seen_at?: string | null
  rejection_reason?: string | null
  verification_notes?: string | null
  verified_at?: string | null
  accepting_appointments: boolean
}

export interface FullProfileResponse {
  id: string
  role: 'patient' | 'doctor'
  full_name: string | null
  preferred_language: string
  email: string | null
  created_at: string
  updated_at: string
  patient_profile?: PatientHealthProfileData
  doctor_profile?: DoctorProfileData
}

export interface DoctorPublicSummary {
  id: string
  full_name: string | null
  preferred_language: string
  specialization: string
  qualification: string | null
  years_experience: number
  bio: string | null
  languages_spoken: string[]
  consultation_modes?: string[]
  consultation_fee_inr: number | null
  is_verified: boolean
  verification_status?: string
  account_status?: string
  availability_status?: 'online' | 'offline' | 'available' | 'busy' | 'in_call' | 'away'
  is_online?: boolean
  last_seen_at?: string | null
  has_avatar?: boolean
  is_following?: boolean
  accepting_appointments: boolean
}

export interface DoctorVerificationDoc {
  id: string
  document_type: 'medical_license' | 'degree_certificate' | 'government_id' | 'other'
  title: string
  original_filename: string
  mime_type: string
  file_size_bytes: number
  created_at: string
}

export interface DoctorDashboardSummary {
  total_assigned_patients: number
  todays_appointments: number
  upcoming_appointments: number
  pending_appointments: number
  pending_queries: number
  completed_consultations: number
  pending_prescriptions: number
  total_prescriptions: number
  active_availability_windows: number
  unread_notifications: number
  verification_status: string
  account_status: string
  availability_status: string
  is_online: boolean
  recent_activity: Array<{
    id: string
    type: string
    title: string
    description: string
    timestamp: string
    is_read: boolean
  }>
}

export interface DoctorAssignedPatient {
  patient_id: string
  full_name: string | null
  preferred_language: string
  consent_granted: boolean
  gender: string | null
  blood_group: string | null
  date_of_birth: string | null
  allergies: string | null
  existing_conditions: string | null
  current_medications: string | null
  medical_history: string | null
  appointments_count: number
  queries_count: number
  prescriptions_count: number
  medical_records_count: number
  latest_consultation_id: string | null
  next_appointment_at: string | null
}

export interface AvailabilityRule {
  id: string
  doctor_id: string
  day_of_week: number | null
  specific_date: string | null
  start_time: string
  end_time: string
  slot_duration_minutes: number
  is_unavailable: boolean
  is_active: boolean
}

export interface BookableSlot {
  start_at: string
  end_at: string
  available: boolean
}

export interface AppointmentItem {
  id: string
  patient_id: string
  doctor_id: string
  patient_name: string | null
  doctor_name: string | null
  doctor_specialization: string | null
  consultation_id: string | null
  scheduled_start: string
  scheduled_end: string
  consultation_mode?: string
  status: string
  reason: string | null
  preferred_language: string
  cancellation_reason: string | null
  created_at: string
}

export interface NotificationItem {
  id: string
  recipient_id: string
  event_type: string
  title: string
  body: string
  related_resource_type: string | null
  related_resource_id: string | null
  is_read: boolean
  read_at: string | null
  created_at: string
}

export interface NotificationsResponse {
  unread_count: number
  items: NotificationItem[]
}

export interface PatientConsent {
  id: string
  patient_id: string
  doctor_id: string | null
  scope: 'medical_profile' | 'queries' | 'consultation_recording' | 'qr_identity'
  granted: boolean
  granted_at: string | null
  revoked_at: string | null
  updated_at: string
}

export interface ClinicalTranslation {
  id: string
  target_language: string
  translated_text: string
  provider: string
  status: string
}

export interface ClinicalMessage {
  id: string
  consultation_id: string
  sender_id: string
  sender_role: 'patient' | 'doctor'
  source_type: string
  original_text: string
  original_language: string
  raw_prediction: string | null
  confidence_score: number | null
  uncertainty_note: string | null
  is_confirmed: boolean
  confirmed_at: string | null
  created_at: string
  translations: ClinicalTranslation[]
}

export interface ConsultationParticipantInfo {
  user_id: string
  role: 'patient' | 'doctor'
  joined_at: string | null
  left_at: string | null
  connection_state: string
}

export interface ConsultationDetail {
  id: string
  appointment_id: string | null
  patient_id: string
  doctor_id: string
  patient_name: string | null
  patient_language: string
  doctor_name: string | null
  doctor_language: string
  status:
    | 'scheduled'
    | 'initiated'
    | 'requested'
    | 'ringing'
    | 'waiting'
    | 'accepted'
    | 'connecting'
    | 'connected'
    | 'active'
    | 'ended'
    | 'rejected'
    | 'missed'
    | 'cancelled'
    | 'failed'
  consultation_mode?: string
  is_direct_request?: boolean
  request_note?: string | null
  requested_at?: string | null
  created_at?: string | null
  accepted_at?: string | null
  started_at: string | null
  ended_at: string | null
  termination_reason?: string | null
  recording_patient_consent: boolean
  recording_doctor_consent: boolean
  recording_active: boolean
  isl_recognition_enabled: boolean
  clinical_notes: string | null
  summary: string | null
  participants: ConsultationParticipantInfo[]
  messages: ClinicalMessage[]
}

export interface WebRtcIceConfig {
  iceServers: RTCIceServer[]
  turnConfigured: boolean
  networkNotice: string
}

export interface IslClinicalAnalysis {
  negations?: string[]
  durations?: string[]
  severity?: string[]
  clinical_terms?: string[]
  requires_confirmation?: boolean
}

export interface IslPredictionResult {
  status:
    | 'model_not_loaded'
    | 'insufficient_frames'
    | 'no_sign_detected'
    | 'low_confidence'
    | 'predicted'
    | 'inference_failed'
  model_provider?: 'islim' | 'isign' | 'dual' | string
  alternate_predictions?: Array<{
    model_provider?: string
    status?: string
    text?: string | null
    confidence_score?: number | null
    inference_ms?: number
  }>
  text: string | null
  raw_text: string | null
  gloss_tokens?: string[]
  gloss_source?: string
  segment_boundary?: string
  clinical_analysis?: IslClinicalAnalysis
  confidence_score: number | null
  avg_logprob: number | null
  frames_used: number
  hand_frames_count: number
  inference_ms: number
  is_duplicate: boolean
  uncertainty_note: string | null
  error?: string | null
}

export interface IslModelStatus {
  active_provider?: 'islim' | 'isign' | 'dual' | string
  loaded: boolean
  initializing?: boolean
  checkpoint_found: boolean
  checkpoint_path?: string | null
  checkpoint_epoch: number | null
  device: string
  load_time_ms: number | null
  error: string | null
  window_frames: number
  min_frames_for_inference: number
  expected_landmarks: number
  isign?: {
    model_id: string
    variant: string
    loaded: boolean
    cached: boolean
    param_count: number | null
    load_time_ms: number | null
    error: string | null
  }
}

export type MedicalRecordCategory =
  | 'Lab Reports'
  | 'Prescriptions'
  | 'Diagnosis'
  | 'Medical History'
  | 'Imaging Reports'
  | 'Other Documents'

export interface MedicalRecordItem {
  id: string
  patient_id: string
  title: string
  category: MedicalRecordCategory
  record_date: string | null
  description: string | null
  original_filename: string
  mime_type: string
  file_size_bytes: number
  checksum_sha256: string
  ocr_status: 'not_configured' | 'not_applicable' | 'completed' | 'failed'
  ocr_text: string | null
  created_at: string
  updated_at: string
}

export interface BackendHealthReady {
  status: 'ready' | 'degraded' | 'unavailable'
  api_status: 'online' | 'offline'
  database: { connected: boolean; error: string | null }
  mediapipe: { ready: boolean; error: string | null; model_complexity?: number }
  recognition_service: {
    status: 'ready' | 'initializing' | 'degraded'
  } & IslModelStatus
  rag_service?: {
    documents_indexed: number
    chunks_indexed: number
    llm_provider: string
    embedder_loaded: boolean
    embed_error?: string | null
  }
  websocket_service?: {
    landmarks_endpoint: string
    isl_preflight_endpoint: string
    isl_consultation_endpoint: string
    signaling_endpoint: string
    notifications_endpoint: string
    binary_frames_supported: boolean
  }
  missing_config?: string[]
  timestamp_ms: number
}

export interface QueryMediaItem {
  id: string
  media_kind: 'audio' | 'video' | 'document' | 'image'
  mime_type: string
  file_size_bytes: number
  duration_seconds: number | null
  created_at: string
}

export interface PatientQueryItem {
  id: string
  patient_id: string
  doctor_id: string | null
  appointment_id: string | null
  patient_name: string | null
  doctor_name: string | null
  title: string
  description: string | null
  medical_context?: string | null
  query_type: 'audio' | 'video_isl' | 'text' | 'document' | 'image'
  status: 'draft' | 'uploading' | 'submitted' | 'received' | 'under_review' | 'responded' | 'closed'
  transcript: string | null
  detected_language: string | null
  translated_transcript: string | null
  summary: string | null
  isl_status: string | null
  doctor_response: string | null
  responded_at: string | null
  created_at: string
  updated_at: string
  media: QueryMediaItem[]
}

export interface QrTokenGenerated {
  id: string
  token: string
  qr_payload: string
  token_prefix: string
  expires_at: string
  ttl_minutes: number
}

export interface QrTokenMeta {
  id: string
  token_prefix: string
  expires_at: string
  revoked_at: string | null
  last_scanned_at: string | null
  is_active: boolean
  created_at: string
}

export interface QrVerifyResponse {
  verified: boolean
  status?: 'valid' | 'consent_required'
  patient: {
    id: string
    full_name: string | null
    preferred_language: string
  }
  consent_granted: boolean
  consent_message: string
  medical_summary: {
    allergies: string | null
    existing_conditions: string | null
    current_medications: string | null
    medical_history: string | null
    emergency_contact_name: string | null
    accessibility_preferences: Record<string, unknown>
  } | null
  appointment_id: string | null
  consultation_id: string | null
}

export interface PrescriptionItem {
  id: string
  consultation_id: string | null
  patient_id: string
  doctor_id: string
  patient_name: string | null
  doctor_name: string | null
  medicine_name: string
  dosage: string
  frequency: string
  duration: string
  instructions: string | null
  status: string
  issued_at: string
}

export interface RagCitation {
  chunk_id: string
  document_id: string
  title: string
  source_name: string
  category: string
  chunk_index: number
  score: number
  snippet: string
}

export interface RagDocumentItem {
  id: string
  title: string
  source_name: string
  category: string
  language: string
  chunk_count: number
  created_at: string
}

export interface RagConversation {
  id: string
  title: string
  language: string
  created_at: string
  updated_at: string
}

export interface RagChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  language: string
  citations: RagCitation[]
  safety_flag: string | null
  retrieval_verified: boolean
  created_at: string
}

export interface TranslationResult {
  status: 'translated' | 'identity' | 'unavailable' | 'error'
  original_text: string
  translated_text: string | null
  source_language: string
  target_language: string
  provider: string
  error: string | null
}

export interface AvatarSegmentInfo {
  text: string
  gloss: string | null
  matched: boolean
  verified_source: string | null
  rig_format?: string | null
  rig_url?: string | null
  frame_count: number
}

export interface AvatarLookupResponse {
  supported: boolean
  coverage?: 'full' | 'partial' | 'unsupported'
  mode:
    | 'validated_sign_asset'
    | 'validated_sign_sequence'
    | 'partial_validated_sign_sequence'
    | 'unsupported_fallback'
  phrase: string
  language: string
  gloss: string | null
  gloss_sequence?: string[]
  normalized_segments?: AvatarSegmentInfo[]
  verified_source: string | null
  rig_format?: string | null
  rig_url?: string | null
  rig_spec?: {
    supported_formats: string[]
    expected_joint_groups: string[]
    assets_dir: string
  }
  animation_frames: unknown[]
  fps: number
  fallback_mode: string | null
  notice: string
}

export interface AuditLogItem {
  id: string
  actor_id: string | null
  actor_role: string | null
  action: string
  resource_type: string
  resource_id: string | null
  outcome: string
  details: Record<string, unknown>
  created_at: string
}
