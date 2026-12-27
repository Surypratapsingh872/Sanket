import '@testing-library/jest-dom/vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { MemoryRouter } from 'react-router-dom'
import { vi, describe, it, expect, beforeEach } from 'vitest'
import { SignAvatarPanel } from '../components/consultation/SignAvatarPanel'
import { PatientIslComposer } from '../components/consultation/PatientIslComposer'
import { DoctorSpeechPanel } from '../components/consultation/DoctorSpeechPanel'
import { RagHealthcareChatbot } from '../components/patient/RagHealthcareChatbot'
import { DoctorQrScannerPanel } from '../components/doctor/DoctorQrScannerPanel'
import { PatientAppointmentsPanel } from '../components/patient/PatientAppointmentsPanel'
import { PatientQrIdentityPanel } from '../components/patient/PatientQrIdentityPanel'
import { PatientQueryRecorderPanel } from '../components/patient/PatientQueryRecorderPanel'
import { DoctorDashboardShellPage } from '../pages/DoctorDashboardShellPage'
import { DoctorPatientsPanel } from '../components/doctor/DoctorPatientsPanel'
import { DoctorPrescriptionsPanel } from '../components/doctor/DoctorPrescriptionsPanel'
import { DoctorProfileVerificationPanel } from '../components/doctor/DoctorProfileVerificationPanel'
import { LoginPage } from '../pages/LoginPage'
import { BackendStatusBanner } from '../components/common/BackendStatusBanner'
import { PatientMedicalRecordsPanel } from '../components/patient/PatientMedicalRecordsPanel'
import { PatientPrescriptionsPanel } from '../components/patient/PatientPrescriptionsPanel'
import { PatientHealthProfilePanel } from '../components/patient/PatientHealthProfilePanel'
import { IncomingCallBanner } from '../components/patient/IncomingCallBanner'
import { IslTranslationPanel } from '../components/patient/IslTranslationPanel'
import { evaluatePasswordPolicy } from '../utils/passwordPolicy'
import * as apiClient from '../services/apiClient'

const mockAuthState = {
  profile: {
    id: 'user-1',
    role: 'patient' as 'patient' | 'doctor',
    full_name: 'Asha Verma',
    preferred_language: 'en',
    created_at: '2026-12-01T00:00:00Z',
    updated_at: '2026-12-01T00:00:00Z',
  },
  user: { id: 'user-1', email: 'asha@example.com' },
  status: 'unauthenticated' as 'loading' | 'authenticated' | 'unauthenticated',
  profileError: null,
  signOut: vi.fn(),
  refreshProfile: vi.fn(),
}

vi.mock('../hooks/useAuth', () => ({
  useAuth: () => mockAuthState,
}))

function renderWithProviders(ui: React.ReactNode) {
  const qc = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  })
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>{ui}</MemoryRouter>
    </QueryClientProvider>,
  )
}

describe('MED-04 Telehealth UI Suite', () => {
  beforeEach(() => {
    vi.restoreAllMocks()
    mockAuthState.profile.role = 'patient'
    mockAuthState.status = 'authenticated'
  })

  it('LoginPage renders role selector, form inputs, and Forgot Password link', () => {
    mockAuthState.status = 'unauthenticated'
    renderWithProviders(<LoginPage />)
    expect(screen.getByLabelText(/Patient Email Address/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/^Password$/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: /Forgot password\?/i })).toHaveAttribute(
      'href',
      '/forgot-password',
    )
  })

  it('PatientAppointmentsPanel loads verified doctors, open slots, and books appointment', async () => {
    const slotStart = new Date(Date.now() + 86_400_000).toISOString()
    const slotEnd = new Date(Date.now() + 86_400_000 + 1_800_000).toISOString()
    const reqSpy = vi
      .spyOn(apiClient, 'apiRequest')
      .mockImplementation(async (path: string, opts?: RequestInit) => {
        if (path.startsWith('/api/doctors/') && path.includes('/slots')) {
          return [
            {
              start_at: slotStart,
              end_at: slotEnd,
              available: true,
            },
          ]
        }
        if (path.startsWith('/api/doctors/verified')) {
          return [
            {
              id: 'doc-1',
              full_name: 'Dr. Meera Iyer',
              preferred_language: 'en',
              specialization: 'General Medicine',
              qualification: 'MBBS',
              years_experience: 8,
              bio: 'Accessible primary care clinician',
              languages_spoken: ['en', 'hi'],
              consultation_modes: ['video', 'isl_assisted_video'],
              consultation_fee_inr: 500,
              is_verified: true,
              verification_status: 'verified',
              accepting_appointments: true,
            },
          ]
        }
        if (path === '/api/appointments' && opts?.method === 'POST') {
          return { id: 'appt-1', consultation_id: 'cons-1', status: 'confirmed', consultation_mode: 'isl_assisted_video' }
        }
        return []
      })

    renderWithProviders(<PatientAppointmentsPanel />)
    await screen.findByText(/Dr\. Meera Iyer/i)
    fireEvent.click(screen.getByRole('button', { name: /^Book Appointment$/i }))

    const slotBtn = await screen.findByRole('button', { name: /\d{1,2}:\d{2}/ })
    fireEvent.click(slotBtn)

    fireEvent.click(screen.getByRole('button', { name: /Confirm Appointment/i }))
    await waitFor(() =>
      expect(reqSpy).toHaveBeenCalledWith(
        '/api/appointments',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
  })

  it('PatientAppointmentsPanel shows honest empty state when zero verified doctors exist', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([])
    renderWithProviders(<PatientAppointmentsPanel />)
    expect(
      await screen.findByText(/No certified doctors available matching your criteria/i),
    ).toBeInTheDocument()
    expect(
      screen.getByText(/clinic administrator must provision and verify doctor profiles/i),
    ).toBeInTheDocument()
  })

  it('PatientQueryRecorderPanel displays multimodal query modes and submitted list', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string) => {
      if (path.startsWith('/api/doctors') || path === '/api/consultations') return []
      if (path === '/api/queries') {
        return [
          {
            id: 'q-1',
            patient_id: 'user-1',
            doctor_id: 'doc-1',
            appointment_id: null,
            patient_name: 'Asha Verma',
            doctor_name: 'Dr. Meera Iyer',
            title: 'Migraine follow-up',
            description: 'Started yesterday evening',
            medical_context: 'No known allergies',
            query_type: 'video_isl',
            status: 'submitted',
            transcript: null,
            detected_language: null,
            translated_transcript: null,
            summary: 'Awaiting review',
            isl_status: 'Awaiting review',
            doctor_response: null,
            responded_at: null,
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
            media: [],
          },
        ]
      }
      return []
    })

    renderWithProviders(<PatientQueryRecorderPanel />)
    expect(screen.getByRole('button', { name: /ISL Video/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Voice Audio/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Document \(PDF\)/i })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Medical Image/i })).toBeInTheDocument()
    expect(await screen.findByText(/Migraine follow-up/i)).toBeInTheDocument()
    expect(screen.getByText(/No known allergies/i)).toBeInTheDocument()
  })

  it('DoctorDashboardShellPage displays patient consultation queue and navigation tabs', async () => {
    mockAuthState.profile.role = 'doctor'
    vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string) => {
      if (path === '/api/appointments') {
        return [
          {
            id: 'appt-1',
            patient_id: 'pat-1',
            doctor_id: 'user-1',
            patient_name: 'Asha Verma',
            doctor_name: 'Dr. Meera Iyer',
            doctor_specialization: 'General',
            consultation_id: 'cons-99',
            scheduled_start: '2026-12-20T10:00:00Z',
            scheduled_end: '2026-12-20T10:30:00Z',
            status: 'confirmed',
            reason: 'Fever review',
            preferred_language: 'hi',
            cancellation_reason: null,
            created_at: '2026-12-18T10:00:00Z',
          },
        ]
      }
        if (path === '/api/doctors/me/dashboard') {
          return {
            total_assigned_patients: 2,
            todays_appointments: 1,
            upcoming_appointments: 1,
            pending_appointments: 0,
            pending_queries: 0,
            completed_consultations: 3,
            pending_prescriptions: 0,
            total_prescriptions: 4,
            active_availability_windows: 2,
            unread_notifications: 1,
            verification_status: 'approved',
            account_status: 'active',
            availability_status: 'online',
            is_online: true,
            recent_activity: [
              {
                id: 'act-1',
                type: 'appointment.booked',
                title: 'New appointment booked',
                description: 'Asha Verma booked a slot.',
                timestamp: '2026-12-18T10:00:00Z',
                is_read: false,
              },
            ],
          }
        }
        if (path.startsWith('/api/notifications')) return { unread_count: 0, items: [] }
        return []
      })

    renderWithProviders(<DoctorDashboardShellPage />)
    const startLink = await screen.findByRole('link', { name: /Start Video Workspace/i })
    expect(startLink).toHaveAttribute('href', '/consultation/cons-99')
    expect(screen.getByText(/Fever review/i)).toBeInTheDocument()
    expect(screen.getByText(/Assigned Patients/i)).toBeInTheDocument()
    expect(screen.getByText(/New appointment booked/i)).toBeInTheDocument()
  })

  it('SignAvatarPanel shows honest captions_and_audio fallback when sign asset unsupported', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      supported: false,
      mode: 'unsupported_fallback',
      phrase: 'Take 500mg paracetamol twice daily',
      language: 'hi',
      gloss: null,
      verified_source: null,
      animation_frames: [],
      fps: 0,
      fallback_mode: 'captions_and_audio',
      notice: 'No validated ISL avatar animation asset covers this phrase.',
    })

    renderWithProviders(
      <SignAvatarPanel phrase="Take 500mg paracetamol twice daily" language="hi" />,
    )

    expect(await screen.findByText(/Sign Avatar Asset Not Available for This Phrase/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Play Audio/i })).toBeInTheDocument()
  })

  it('PatientIslComposer preserves edited negation text and sends confirmed clinical message', async () => {
    const reqSpy = vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string) => {
      if (path.startsWith('/api/isl/status')) {
        return {
          loaded: true,
          checkpoint_found: true,
          checkpoint_epoch: 103,
          device: 'cpu',
          window_frames: 32,
          min_frames_for_inference: 16,
          expected_landmarks: 94,
        }
      }
      return { id: 'msg-1' }
    })

    const onSent = vi.fn()
    renderWithProviders(
      <PatientIslComposer
        consultationId="cons-123"
        preferredLanguage="en"
        localStream={null}
        islEnabled={false}
        onToggleIsl={vi.fn()}
        onMessageSent={onSent}
      />,
    )

    expect(await screen.findByText(/ISLiM Model Loaded \(Epoch 103/i)).toBeInTheDocument()
    const textarea = screen.getByPlaceholderText(/Signed ISLiM draft appears here/i)
    fireEvent.change(textarea, { target: { value: 'I do not have chest pain, only headache.' } })

    const submitBtn = screen.getByRole('button', { name: /Confirm & Send to Doctor/i })
    fireEvent.click(submitBtn)

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1))
    expect(reqSpy).toHaveBeenCalledWith(
      '/api/consultations/cons-123/messages',
      expect.objectContaining({
        method: 'POST',
        body: expect.stringContaining('I do not have chest pain, only headache.'),
      }),
    )
  })

  it('DoctorSpeechPanel translates clinical instructions before sending', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      status: 'translated',
      original_text: 'Rest and drink water',
      translated_text: 'आराम करें और पानी पिएं',
      source_language: 'en',
      target_language: 'hi',
      provider: 'deep_translator',
      error: null,
    })

    renderWithProviders(
      <DoctorSpeechPanel consultationId="cons-123" patientLanguage="hi" />,
    )

    const textarea = screen.getByPlaceholderText(/Doctor clinical instruction/i)
    fireEvent.change(textarea, { target: { value: 'Rest and drink water' } })

    fireEvent.click(screen.getByRole('button', { name: /Preview HI/i }))
    expect(await screen.findByText(/आराम करें और पानी पिएं/)).toBeInTheDocument()
  })

  it('RagHealthcareChatbot renders verified citations and emergency warnings accurately', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string) => {
      if (path === '/api/rag/conversations') return []
      if (path === '/api/rag/chat') {
        return {
          conversation_id: 'conv-1',
          message_id: 'm-1',
          answer: 'URGENT SAFETY NOTICE: Call 112 immediately.',
          language: 'en',
          safety_flag: 'emergency',
          retrieval_verified: true,
          citations: [
            {
              chunk_id: 'c-1',
              document_id: 'd-1',
              title: 'Emergency Red-Flag Symptoms',
              source_name: 'MED-04 Curated Clinical Guidance',
              category: 'emergency',
              chunk_index: 0,
              score: 0.91,
              snippet: 'Seek emergency care for chest pain.',
            },
          ],
          created_at: new Date().toISOString(),
        }
      }
      if (path.includes('/messages')) {
        return [
          {
            id: 'm-1',
            role: 'assistant',
            content: 'URGENT SAFETY NOTICE: Call 112 immediately.',
            language: 'en',
            safety_flag: 'emergency',
            retrieval_verified: true,
            citations: [
              {
                chunk_id: 'c-1',
                document_id: 'd-1',
                title: 'Emergency Red-Flag Symptoms',
                source_name: 'MED-04 Curated Clinical Guidance',
                category: 'emergency',
                chunk_index: 0,
                score: 0.91,
                snippet: 'Seek emergency care for chest pain.',
              },
            ],
            created_at: new Date().toISOString(),
          },
        ]
      }
      return []
    })

    renderWithProviders(<RagHealthcareChatbot />)
    fireEvent.change(screen.getByPlaceholderText(/Ask about fever, cough, headache/i), {
      target: { value: 'I have chest pain' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Ask/i }))

    expect(await screen.findByText(/Emergency Safety Warning/i)).toBeInTheDocument()
    expect(await screen.findByText(/Emergency Red-Flag Symptoms/i)).toBeInTheDocument()
  })

  it('DoctorQrScannerPanel verifies manual QR token and respects consent status', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      verified: true,
      patient: { id: 'pat-1', full_name: 'Asha Verma', preferred_language: 'hi' },
      consent_granted: false,
      consent_message: 'Identity verified, medical record sharing consent not enabled.',
      medical_summary: null,
      appointment_id: null,
      consultation_id: null,
    })

    renderWithProviders(<DoctorQrScannerPanel />)
    fireEvent.change(screen.getByPlaceholderText(/Manual fallback/i), {
      target: { value: 'm04qr_test_opaque_token_123' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Verify Token/i }))

    expect(await screen.findByText(/Verified Identity: Asha Verma/i)).toBeInTheDocument()
    expect(
      await screen.findByText(/Medical details hidden until patient enables record-sharing consent/i),
    ).toBeInTheDocument()
  })

  it('PatientQrIdentityPanel renders generated SVG QR pass and copy/revoke controls', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string, opts?: RequestInit) => {
      if (path === '/api/qr/tokens' && opts?.method === 'POST') {
        return {
          id: 'qr-1',
          token: 'm04qr_generated_live_token_abc',
          qr_payload: 'm04qr_generated_live_token_abc',
          token_prefix: 'm04qr_genera',
          expires_at: '2026-12-20T12:00:00Z',
          ttl_minutes: 15,
        }
      }
      return []
    })

    const { container } = renderWithProviders(<PatientQrIdentityPanel />)
    expect(await screen.findByText(/Active Temporary Health Identity/i)).toBeInTheDocument()
    expect(screen.getByText(/m04qr_generated_live_token_abc/i)).toBeInTheDocument()
    expect(container.querySelector('svg')).not.toBeNull()
  })

  it('evaluatePasswordPolicy enforces lowercase, uppercase, number, symbol, and min 8 chars', () => {
    expect(evaluatePasswordPolicy('weak123').valid).toBe(false)
    expect(evaluatePasswordPolicy('Weakpass1').valid).toBe(false)
    expect(evaluatePasswordPolicy('StrongPass1!').valid).toBe(true)
  })

  it('BackendStatusBanner distinguishes initializing and database unavailable states', async () => {
    vi.spyOn(apiClient, 'checkBackendHealth').mockResolvedValueOnce({
      ok: false,
      kind: 'database_unavailable',
      message: 'Database offline.',
      payload: {
        status: 'unavailable',
        api_status: 'online',
        database: { connected: false, error: 'Database offline.' },
        mediapipe: { ready: true, error: null },
        recognition_service: {
          status: 'initializing',
          loaded: false,
          initializing: true,
          checkpoint_found: true,
          checkpoint_epoch: 103,
          device: 'cpu',
          load_time_ms: null,
          error: null,
          window_frames: 32,
          min_frames_for_inference: 16,
          expected_landmarks: 94,
        },
        timestamp_ms: Date.now(),
      },
    })
    renderWithProviders(<BackendStatusBanner />)
    expect(await screen.findByText(/Database offline/i)).toBeInTheDocument()
  })

  it('PatientPrescriptionsPanel renders loaded prescriptions cleanly', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([
      {
        id: 'rx-1',
        consultation_id: 'cons-1',
        patient_id: 'user-1',
        doctor_id: 'doc-1',
        patient_name: 'Asha Verma',
        doctor_name: 'Dr. Meera Iyer',
        medicine_name: 'Paracetamol',
        dosage: '500mg',
        frequency: 'Twice daily',
        duration: '3 days',
        instructions: 'After meals',
        status: 'active',
        issued_at: new Date().toISOString(),
      },
    ])
    renderWithProviders(<PatientPrescriptionsPanel />)
    expect(await screen.findByText(/Paracetamol/i)).toBeInTheDocument()
    expect(screen.getByText(/Dr\. Meera Iyer/i)).toBeInTheDocument()
  })

  it('PatientMedicalRecordsPanel displays uploaded records and honest OCR disabled badge', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue([
      {
        id: 'rec-1',
        patient_id: 'user-1',
        title: 'Lipid Profile Lab Report',
        category: 'Lab Reports',
        record_date: '2026-12-18',
        description: 'Annual check',
        original_filename: 'lipid.pdf',
        mime_type: 'application/pdf',
        file_size_bytes: 20480,
        checksum_sha256: 'abcdef1234567890',
        ocr_status: 'not_configured',
        ocr_text: null,
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      },
    ])
    renderWithProviders(<PatientMedicalRecordsPanel />)
    expect(await screen.findByText(/Lipid Profile Lab Report/i)).toBeInTheDocument()
    expect(screen.getByText(/OCR: Disabled \(Optional\)/i)).toBeInTheDocument()
  })

  it('PatientHealthProfilePanel displays extended demographic inputs cleanly', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string) => {
      if (path === '/api/profiles/me') {
        return {
          ...mockAuthState.profile,
          email: 'asha@example.com',
          patient_profile: {
            date_of_birth: '1994-05-12',
            gender: 'Female',
            blood_group: 'O+',
            height_cm: 164,
            weight_kg: 59,
            has_avatar: false,
            phone: '+91-9000000000',
            address: null,
            accessibility_preferences: { isl_preferred: true, captions: true, high_contrast: false },
            emergency_contact_name: null,
            emergency_contact_phone: null,
            medical_history: null,
            allergies: 'Dust',
            existing_conditions: null,
            current_medications: null,
            consent_to_share_records: false,
          },
        }
      }
      return []
    })
    renderWithProviders(<PatientHealthProfilePanel />)
    expect(await screen.findByDisplayValue('Female')).toBeInTheDocument()
    expect(screen.getByDisplayValue('O+')).toBeInTheDocument()
    expect(screen.getByDisplayValue('164')).toBeInTheDocument()
  })

  it('DoctorQrScannerPanel clearly surfaces Revoked QR errors from ApiError', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockRejectedValue(
      new apiClient.ApiError('This QR identity token has been revoked by the patient.', 403, 'client', 'revoked'),
    )
    renderWithProviders(<DoctorQrScannerPanel />)
    fireEvent.change(screen.getByPlaceholderText(/Manual fallback/i), {
      target: { value: 'm04qr_revoked_123' },
    })
    fireEvent.click(screen.getByRole('button', { name: /Verify Token/i }))
    expect(await screen.findByText(/Revoked QR/i)).toBeInTheDocument()
  })

  it('IncomingCallBanner renders incoming doctor invitation cleanly', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      unread_count: 1,
      items: [
        {
          id: 'notif-call-1',
          recipient_id: 'user-1',
          event_type: 'consultation.incoming_call',
          title: 'Incoming Doctor Video Call',
          body: 'Dr. Ananya is ready for your live teleconsultation.',
          related_resource_type: 'consultation',
          related_resource_id: 'cons-live-1',
          is_read: false,
          read_at: null,
          created_at: new Date().toISOString(),
        },
      ],
    })
    renderWithProviders(<IncomingCallBanner />)
    expect(await screen.findByText(/Incoming Doctor Video Call/i)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: /Accept & Join Call/i })).toBeInTheDocument()
  })

  it('IslTranslationPanel shows live ISLiM prediction and copies text to editable draft', () => {
    renderWithProviders(
      <IslTranslationPanel
        recognitionState="sign_detected"
        connectionState="not_connected"
        isCameraActive={true}
        recognitionEnabled={true}
        onToggleRecognition={vi.fn()}
        framesBuffered={32}
        handFramesCount={28}
        windowTarget={32}
        latestPrediction={{
          status: 'predicted',
          text: 'hello doctor headache',
          raw_text: 'hello doctor headache',
          confidence_score: 0.78,
          avg_logprob: -0.4,
          frames_used: 32,
          hand_frames_count: 28,
          inference_ms: 42,
          is_duplicate: false,
          uncertainty_note: 'Verify clinical accuracy before confirming.',
        }}
      />,
    )
    expect(screen.getByText(/hello doctor headache/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Use in Clinical Message Draft/i }))
    expect(screen.getByDisplayValue('hello doctor headache')).toBeInTheDocument()
  })

  it('DoctorPatientsPanel respects consent status and renders consented patient medical history', async () => {
    mockAuthState.profile.role = 'doctor'
    vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string) => {
      if (path === '/api/doctors/me/patients') {
        return [
          {
            patient_id: 'pat-1',
            full_name: 'Kavya Nair',
            preferred_language: 'en',
            consent_granted: true,
            gender: 'Female',
            blood_group: 'B+',
            date_of_birth: '1995-03-10',
            allergies: 'Latex allergy',
            existing_conditions: 'Mild Asthma',
            current_medications: 'Salbutamol',
            medical_history: 'Childhood bronchitis',
            appointments_count: 1,
            queries_count: 1,
            prescriptions_count: 1,
            medical_records_count: 0,
            latest_consultation_id: 'cons-10',
            next_appointment_at: '2026-12-22T09:00:00Z',
          },
        ]
      }
      return []
    })

    renderWithProviders(<DoctorPatientsPanel />)
    const patBtn = await screen.findByText(/Kavya Nair/i)
    fireEvent.click(patBtn)
    expect(await screen.findByText(/Latex allergy/i)).toBeInTheDocument()
    expect(screen.getByText(/Salbutamol/i)).toBeInTheDocument()
  })

  it('DoctorPrescriptionsPanel allows issuing a digital prescription to an assigned patient', async () => {
    mockAuthState.profile.role = 'doctor'
    const reqSpy = vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string, opts?: RequestInit) => {
      if (path === '/api/doctors/me/patients') {
        return [
          {
            patient_id: 'pat-1',
            full_name: 'Kavya Nair',
            preferred_language: 'en',
            consent_granted: true,
            gender: null,
            blood_group: null,
            date_of_birth: null,
            allergies: null,
            existing_conditions: null,
            current_medications: null,
            medical_history: null,
            appointments_count: 1,
            queries_count: 0,
            prescriptions_count: 0,
            medical_records_count: 0,
            latest_consultation_id: 'cons-10',
            next_appointment_at: null,
          },
        ]
      }
      if (path === '/api/prescriptions' && opts?.method === 'POST') {
        return {
          id: 'rx-new',
          consultation_id: 'cons-10',
          patient_id: 'pat-1',
          doctor_id: 'user-1',
          patient_name: 'Kavya Nair',
          doctor_name: 'Dr. Meera Iyer',
          medicine_name: 'Cetirizine',
          dosage: '10mg',
          frequency: 'Once nightly',
          duration: '5 days',
          instructions: 'Before sleep',
          status: 'issued',
          issued_at: new Date().toISOString(),
        }
      }
      return []
    })

    renderWithProviders(<DoctorPrescriptionsPanel preselectedPatientId="pat-1" preselectedConsultationId="cons-10" />)
    await screen.findByDisplayValue(/Kavya Nair/i)
    fireEvent.change(screen.getByLabelText(/Medicine Name/i), { target: { value: 'Cetirizine' } })
    fireEvent.change(screen.getByLabelText(/Dosage/i), { target: { value: '10mg' } })
    fireEvent.change(screen.getByLabelText(/Frequency/i), { target: { value: 'Once nightly' } })
    fireEvent.change(screen.getByLabelText(/Duration/i), { target: { value: '5 days' } })
    fireEvent.click(screen.getByRole('button', { name: /Save & Issue Prescription/i }))

    await waitFor(() =>
      expect(reqSpy).toHaveBeenCalledWith(
        '/api/prescriptions',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
    expect(await screen.findByText(/Prescription verified and issued/i)).toBeInTheDocument()
  })

  it('DoctorProfileVerificationPanel renders Verification Pending status and license uploader', async () => {
    mockAuthState.profile.role = 'doctor'
    vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string) => {
      if (path === '/api/profiles/me') {
        return {
          ...mockAuthState.profile,
          role: 'doctor',
          email: 'doc@example.com',
          doctor_profile: {
            phone: '+91-9800000000',
            has_avatar: false,
            specialization: 'General Medicine',
            registration_number: 'NMC-100',
            qualification: 'MBBS',
            years_experience: 5,
            bio: 'Telehealth specialist',
            languages_spoken: ['en', 'hi'],
            consultation_modes: ['video', 'isl_assisted_video'],
            consultation_fee_inr: 500,
            is_verified: false,
            verification_status: 'verification_pending',
            account_status: 'active',
            availability_status: 'offline',
            is_online: false,
            last_seen_at: null,
            rejection_reason: null,
            verification_notes: null,
            verified_at: null,
            accepting_appointments: true,
          },
        }
      }
      return []
    })
    renderWithProviders(<DoctorProfileVerificationPanel />)
    expect(await screen.findByText(/Verification Status: VERIFICATION PENDING/i)).toBeInTheDocument()
    expect(screen.getByText(/Private Verification Credentials/i)).toBeInTheDocument()
  })

  it('Doctor IncomingCallBanner renders incoming patient call alert and dispatches reject action', async () => {
    mockAuthState.profile.role = 'doctor'
    const reqSpy = vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string) => {
      if (path.startsWith('/api/notifications?')) {
        return {
          unread_count: 1,
          items: [
            {
              id: 'notif-doc-call-1',
              recipient_id: 'user-1',
              event_type: 'consultation.incoming_call',
              title: 'Incoming Patient Video Consultation',
              body: 'Asha Verma started the scheduled video consultation and is waiting for you to accept.',
              related_resource_type: 'consultation',
              related_resource_id: 'cons-patient-ring-1',
              is_read: false,
              read_at: null,
              created_at: new Date().toISOString(),
            },
          ],
        }
      }
      return { ok: true }
    })

    renderWithProviders(<IncomingCallBanner role="doctor" />)
    expect(await screen.findByText(/Incoming Patient Video Consultation/i)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: /Decline/i }))
    await waitFor(() =>
      expect(reqSpy).toHaveBeenCalledWith(
        '/api/consultations/cons-patient-ring-1/call-respond',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ action: 'reject' }),
        }),
      ),
    )
  })

  it('PatientAppointmentsPanel renders Start Video Consultation CTA and calls call-invite', async () => {
    mockAuthState.profile.role = 'patient'
    const futureIso = new Date(Date.now() + 3600_000).toISOString()
    const reqSpy = vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string) => {
      if (path === '/api/appointments') {
        return [
          {
            id: 'appt-live-1',
            patient_id: 'user-1',
            doctor_id: 'doc-1',
            patient_name: 'Asha Verma',
            doctor_name: 'Dr. Meera Iyer',
            doctor_specialization: 'General Medicine',
            consultation_id: 'cons-live-88',
            scheduled_start: futureIso,
            scheduled_end: futureIso,
            status: 'confirmed',
            consultation_mode: 'isl_assisted_video',
            reason: 'Cough',
            preferred_language: 'en',
            cancellation_reason: null,
            created_at: new Date().toISOString(),
          },
        ]
      }
      if (path.startsWith('/api/doctors') || path === '/api/consultations') return []
      return { invited: true }
    })

    renderWithProviders(<PatientAppointmentsPanel />)
    const startBtn = await screen.findByRole('button', { name: /Start Video Consultation/i })
    fireEvent.click(startBtn)
    await waitFor(() =>
      expect(reqSpy).toHaveBeenCalledWith('/api/consultations/cons-live-88/call-invite', { method: 'POST' }),
    )
  })

  it('PatientAppointmentsPanel supports Follow Doctor and Request Direct Call workflow', async () => {
    mockAuthState.profile.role = 'patient'
    const reqSpy = vi.spyOn(apiClient, 'apiRequest').mockImplementation(async (path: string) => {
      if (path.startsWith('/api/doctors/verified')) {
        return [
          {
            id: 'doc-follow-1',
            full_name: 'Dr. Kavita Rao',
            preferred_language: 'hi',
            specialization: 'Pulmonology',
            qualification: 'MBBS, MD',
            years_experience: 9,
            bio: null,
            languages_spoken: ['en', 'hi'],
            consultation_modes: ['isl_assisted_video', 'video'],
            consultation_fee_inr: 600,
            is_verified: true,
            verification_status: 'approved',
            account_status: 'active',
            availability_status: 'online',
            is_online: true,
            last_seen_at: new Date().toISOString(),
            has_avatar: false,
            is_following: true,
            accepting_appointments: true,
          },
        ]
      }
      if (path === '/api/appointments' || path === '/api/consultations') return []
      return { id: 'cons-direct-1', doctor_name: 'Dr. Kavita Rao', status: 'requested' }
    })

    renderWithProviders(<PatientAppointmentsPanel />)
    const directBtn = await screen.findByRole('button', { name: /Request Direct Call/i })
    fireEvent.click(directBtn)
    await waitFor(() =>
      expect(reqSpy).toHaveBeenCalledWith(
        '/api/doctors/doc-follow-1/call-request',
        expect.objectContaining({ method: 'POST' }),
      ),
    )
    expect(await screen.findByText(/Status: REQUESTED/i)).toBeInTheDocument()
  })

  it('SignAvatarPanel renders Three.js 3D viewport standby and playback speed selector cleanly', async () => {
    vi.spyOn(apiClient, 'apiRequest').mockResolvedValue({
      supported: false,
      coverage: 'partial',
      mode: 'partial_validated_sign_sequence',
      phrase: 'Drink water. Take rest.',
      language: 'hi',
      gloss: 'DRINK WATER',
      normalized_segments: [
        { text: 'Drink water', gloss: 'DRINK WATER', matched: true, verified_source: 'ISLRTC', frame_count: 10 },
        { text: 'Take rest', gloss: null, matched: false, verified_source: null, frame_count: 0 },
      ],
      verified_source: null,
      animation_frames: [],
      fps: 0,
      fallback_mode: 'captions_and_audio',
      notice: 'Partial coverage notice.',
    })

    renderWithProviders(<SignAvatarPanel phrase="Drink water. Take rest." language="hi" />)
    expect(await screen.findByText(/3D Sign Avatar Viewport \(Standby\)/i)).toBeInTheDocument()
    expect(screen.getByLabelText(/Speech playback speed/i)).toBeInTheDocument()
    expect(screen.getByText(/Take rest: Unsupported/i)).toBeInTheDocument()
  })
})
