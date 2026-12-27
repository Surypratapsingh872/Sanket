import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import {
  AlertTriangle,
  Camera,
  CameraOff,
  FileText,
  Mic,
  MicOff,
  PhoneCall,
  PhoneOff,
  Radio,
  RefreshCw,
  ShieldCheck,
  SwitchCamera,
} from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../hooks/useAuth'
import { useWebRTC } from '../hooks/useWebRTC'
import { apiRequest } from '../services/apiClient'
import type { ClinicalMessage, ConsultationDetail, IslClinicalAnalysis, TranslationResult } from '../types/telehealth'
import { DoctorSpeechPanel } from '../components/consultation/DoctorSpeechPanel'
import { PatientIslComposer } from '../components/consultation/PatientIslComposer'
import { SignAvatarPanel } from '../components/consultation/SignAvatarPanel'
import { RagHealthcareChatbot } from '../components/patient/RagHealthcareChatbot'

type SideTab = 'bridge' | 'clinical' | 'assistant'

export function ConsultationShellPage() {
  const { id: consultationId = '' } = useParams<{ id: string }>()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const { profile } = useAuth()
  const role: 'patient' | 'doctor' = profile?.role === 'doctor' ? 'doctor' : 'patient'

  const [sideTab, setSideTab] = useState<SideTab>('bridge')
  const [islEnabled, setIslEnabled] = useState(false)
  const [liveDraftCaption, setLiveDraftCaption] = useState<string | null>(null)
  const [liveIslMeta, setLiveIslMeta] = useState<{
    status: string
    glossTokens: string[]
    clinicalAnalysis: IslClinicalAnalysis
    confidenceScore: number | null
    uncertaintyNote: string | null
    timestampMs: number | null
  } | null>(null)
  const [editingMsgId, setEditingMsgId] = useState<string | null>(null)
  const [editingMsgText, setEditingMsgText] = useState('')
  const [patientLangOverride, setPatientLangOverride] = useState<string | null>(null)
  const [onDemandTranslation, setOnDemandTranslation] = useState<{ key: string; text: string } | null>(null)
  const [elapsedSec, setElapsedSec] = useState(0)

  // Clinical Notes & Rx form (Doctor)
  const [notesDraft, setNotesDraft] = useState<string | null>(null)
  const [summaryDraft, setSummaryDraft] = useState<string | null>(null)
  const [rxForm, setRxForm] = useState({
    medicine_name: '',
    dosage: '',
    frequency: '',
    duration: '',
    instructions: '',
  })
  const [rxMessage, setRxMessage] = useState<string | null>(null)
  const [ringStatus, setRingStatus] = useState<string | null>(null)

  const remoteVideoRef = useRef<HTMLVideoElement | null>(null)
  const localVideoRef = useRef<HTMLVideoElement | null>(null)

  const {
    data: consultation,
    isLoading,
    error: loadError,
    refetch,
  } = useQuery<ConsultationDetail>({
    queryKey: ['consultation-detail', consultationId],
    enabled: Boolean(consultationId),
    queryFn: () => apiRequest<ConsultationDetail>(`/api/consultations/${consultationId}`),
    refetchInterval: (query) => {
      const st = query.state.data?.status
      return st === 'requested' || st === 'ringing' ? 3_000 : false
    },
  })

  useEffect(() => {
    if (!consultationId) return
    void apiRequest(`/api/consultations/${consultationId}/join`, { method: 'POST' })
      .then(() => refetch())
      .catch(() => {})
  }, [consultationId, refetch])

  const notes = notesDraft ?? consultation?.clinical_notes ?? ''
  const summary = summaryDraft ?? consultation?.summary ?? ''
  const canConnectWebRtc = Boolean(
    consultation &&
      !['ended', 'rejected', 'cancelled'].includes(consultation.status) &&
      !(role === 'patient' && consultation.status === 'requested'),
  )

  const webrtc = useWebRTC({
    consultationId,
    role,
    enabled: canConnectWebRtc,
    onEvent: (evt) => {
      if (evt.type === 'clinical.message') {
        void queryClient.invalidateQueries({ queryKey: ['consultation-detail', consultationId] })
        setLiveDraftCaption(null)
        setLiveIslMeta(null)
      } else if (evt.type === 'caption.update' && typeof evt.text === 'string') {
        setLiveDraftCaption(evt.text)
        setLiveIslMeta({
          status: typeof evt.status === 'string' ? evt.status : 'predicted',
          glossTokens: Array.isArray(evt.gloss_tokens) ? (evt.gloss_tokens as string[]) : [],
          clinicalAnalysis: (evt.clinical_analysis as IslClinicalAnalysis) || {},
          confidenceScore: typeof evt.confidence_score === 'number' ? evt.confidence_score : null,
          uncertaintyNote: typeof evt.uncertainty_note === 'string' ? evt.uncertainty_note : null,
          timestampMs: typeof evt.timestamp_ms === 'number' ? evt.timestamp_ms : null,
        })
      } else if (
        evt.type === 'recording.consent_update' ||
        evt.type === 'consultation.ended' ||
        evt.type === 'call.state'
      ) {
        void queryClient.invalidateQueries({ queryKey: ['consultation-detail', consultationId] })
      } else if (evt.type === 'call.accepted') {
        setRingStatus(
          role === 'doctor'
            ? 'Patient accepted call — connecting media...'
            : 'Doctor accepted call — connecting media...',
        )
        void queryClient.invalidateQueries({ queryKey: ['consultation-detail', consultationId] })
      } else if (evt.type === 'call.declined') {
        setRingStatus(
          role === 'doctor'
            ? 'Patient declined the call invite.'
            : 'Doctor is currently unavailable and declined the call.',
        )
        void queryClient.invalidateQueries({ queryKey: ['consultation-detail', consultationId] })
      } else if (evt.type === 'call.cancelled') {
        setRingStatus('Call invitation was cancelled.')
        void queryClient.invalidateQueries({ queryKey: ['consultation-detail', consultationId] })
      }
    },
  })

  useEffect(() => {
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = webrtc.remoteStream
    }
  }, [webrtc.remoteStream])

  useEffect(() => {
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = webrtc.localStream
    }
  }, [webrtc.localStream])

  useEffect(() => {
    if (webrtc.connectionState === 'connected' || webrtc.connectionState === 'failed') {
      void refetch()
    }
  }, [webrtc.connectionState, refetch])

  useEffect(() => {
    if (consultation?.status === 'ended') return
    const timer = window.setInterval(() => setElapsedSec((s) => s + 1), 1000)
    return () => window.clearInterval(timer)
  }, [consultation?.status])

  const recordingConsentMutation = useMutation({
    mutationFn: (consented: boolean) =>
      apiRequest(`/api/consultations/${consultationId}/recording-consent`, {
        method: 'POST',
        body: JSON.stringify({ consented }),
      }),
    onSuccess: () => refetch(),
  })

  const saveNotesMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/consultations/${consultationId}/notes`, {
        method: 'PUT',
        body: JSON.stringify({
          clinical_notes: notes,
          summary,
          isl_recognition_enabled: islEnabled,
        }),
      }),
    onSuccess: () => refetch(),
  })

  const issueRxMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/prescriptions', {
        method: 'POST',
        body: JSON.stringify({
          consultation_id: consultationId,
          patient_id: consultation?.patient_id,
          ...rxForm,
        }),
      }),
    onSuccess: () => {
      setRxForm({ medicine_name: '', dosage: '', frequency: '', duration: '', instructions: '' })
      setRxMessage('Prescription verified and issued to patient portal.')
    },
    onError: (err) => {
      setRxMessage(err instanceof Error ? err.message : 'Unable to create prescription.')
    },
  })

  const ringPeerMutation = useMutation({
    mutationFn: () =>
      apiRequest(`/api/consultations/${consultationId}/call-invite`, {
        method: 'POST',
      }),
    onSuccess: () => {
      setRingStatus(
        role === 'doctor'
          ? 'Patient notified of incoming call.'
          : 'Waiting for doctor to accept incoming consultation...',
      )
      void refetch()
    },
    onError: (err) => {
      setRingStatus(err instanceof Error ? err.message : 'Could not send call invite.')
    },
  })

  async function handleEndConsultation() {
    webrtc.hangupLocal()
    try {
      await apiRequest(`/api/consultations/${consultationId}/end`, { method: 'POST' })
    } finally {
      navigate(role === 'doctor' ? '/doctor' : '/patient')
    }
  }

  const editMessageMutation = useMutation({
    mutationFn: ({ messageId, originalText }: { messageId: string; originalText: string }) =>
      apiRequest(`/api/consultations/${consultationId}/messages/${messageId}`, {
        method: 'PUT',
        body: JSON.stringify({ original_text: originalText, is_confirmed: true }),
      }),
    onSuccess: () => {
      setEditingMsgId(null)
      setEditingMsgText('')
      void refetch()
    },
  })

  const latestDoctorMessage = useMemo(() => {
    const msgs = consultation?.messages || []
    const doctorMsgs = msgs.filter((m) => m.sender_role === 'doctor')
    return doctorMsgs.length > 0 ? doctorMsgs[doctorMsgs.length - 1] : null
  }, [consultation?.messages])

  const activePatientLang =
    patientLangOverride || consultation?.patient_language || profile?.preferred_language || 'en'

  useEffect(() => {
    if (!latestDoctorMessage) return
    const existing = latestDoctorMessage.translations.find((t) => t.target_language === activePatientLang)
    if (existing || activePatientLang === (latestDoctorMessage.original_language || 'en')) {
      return
    }
    const cacheKey = `${latestDoctorMessage.id}::${activePatientLang}`
    let active = true
    void apiRequest<TranslationResult>('/api/speech/translate', {
      method: 'POST',
      body: JSON.stringify({
        text: latestDoctorMessage.original_text,
        source_language: latestDoctorMessage.original_language || 'en',
        target_language: activePatientLang,
      }),
    })
      .then((res) => {
        if (active && res.translated_text) {
          setOnDemandTranslation({ key: cacheKey, text: res.translated_text })
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [latestDoctorMessage, activePatientLang])

  const patientCaptionPhrase = useMemo(() => {
    if (!latestDoctorMessage) return null
    const tr = latestDoctorMessage.translations.find((t) => t.target_language === activePatientLang)
    if (tr?.translated_text) return tr.translated_text
    const cacheKey = `${latestDoctorMessage.id}::${activePatientLang}`
    if (onDemandTranslation?.key === cacheKey) return onDemandTranslation.text
    return latestDoctorMessage.original_text
  }, [latestDoctorMessage, activePatientLang, onDemandTranslation])

  const formattedDuration = `${String(Math.floor(elapsedSec / 60)).padStart(2, '0')}:${String(elapsedSec % 60).padStart(2, '0')}`

  if (isLoading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-navy-950 text-sm text-white">
        Connecting to consultation session...
      </div>
    )
  }

  if (loadError || !consultation) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-surface-50 p-6 text-center">
        <AlertTriangle className="h-8 w-8 text-rose-600" />
        <p className="text-sm font-semibold text-navy-900">
          {loadError instanceof Error ? loadError.message : 'Unauthorized or invalid consultation.'}
        </p>
        <button
          type="button"
          onClick={() => navigate(role === 'doctor' ? '/doctor' : '/patient')}
          className="rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white"
        >
          Back to Portal
        </button>
      </div>
    )
  }

  const myConsent =
    role === 'patient'
      ? consultation.recording_patient_consent
      : consultation.recording_doctor_consent

  return (
    <div className="flex min-h-screen flex-col bg-navy-950 text-white">
      {/* Top status bar */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-800 bg-navy-900 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-3">
          <span className="rounded-md bg-teal-600 px-2.5 py-1 text-xs font-bold uppercase tracking-wide">
            SanketCare Telehealth
          </span>
          <div>
            <h1 className="text-sm font-bold">
              {role === 'doctor'
                ? `Patient: ${consultation.patient_name || 'Verified Patient'} (${consultation.patient_language.toUpperCase()})`
                : `Doctor: ${consultation.doctor_name || 'Attending Clinician'}`}
            </h1>
            <p className="flex flex-wrap items-center gap-2 text-[11px] text-blue-100">
              <span>Session: {consultation.status.toUpperCase()}</span>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-bold uppercase ${
                  webrtc.connectionState === 'connected'
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : webrtc.connectionState === 'failed' || webrtc.connectionState === 'disconnected'
                      ? 'bg-rose-500/20 text-rose-300'
                      : 'bg-amber-500/20 text-amber-200'
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    webrtc.connectionState === 'connected'
                      ? 'bg-emerald-400'
                      : webrtc.connectionState === 'failed' || webrtc.connectionState === 'disconnected'
                        ? 'bg-rose-400'
                        : 'bg-amber-300'
                  }`}
                />
                {webrtc.connectionState === 'connected'
                  ? 'Connected (DTLS-SRTP)'
                  : `WebRTC: ${webrtc.connectionState.replace(/_/g, ' ')}`}
              </span>
              <span>ICE: {webrtc.iceConnectionState}</span>
              <span>{webrtc.iceConfig?.turnConfigured ? 'TURN Relay Ready' : 'STUN Only'}</span>
              <span>Media: {webrtc.remoteVideoTracks}V/{webrtc.remoteAudioTracks}A</span>
              <span>Timer: {formattedDuration}</span>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {consultation.status !== 'ended' && (
            <button
              type="button"
              disabled={ringPeerMutation.isPending}
              onClick={() => ringPeerMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-50 cursor-pointer"
            >
              <PhoneCall className="h-3.5 w-3.5" />
              {ringStatus || (role === 'doctor' ? 'Ring Patient' : 'Ring Doctor')}
            </button>
          )}
          {consultation.recording_active && (
            <span className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-3 py-1 text-xs font-bold text-white">
              <Radio className="h-3.5 w-3.5 animate-pulse" /> RECORDING CONSENTED
            </span>
          )}
          <button
            type="button"
            onClick={() => recordingConsentMutation.mutate(!myConsent)}
            className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold ${
              myConsent
                ? 'border-rose-400 bg-rose-950/60 text-rose-200'
                : 'border-navy-700 bg-navy-800 text-navy-200 hover:bg-navy-700'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" />
            {myConsent ? 'Revoke Rec Consent' : 'Consent to Record'}
          </button>
          <button
            type="button"
            onClick={() => void handleEndConsultation()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700"
          >
            <PhoneOff className="h-3.5 w-3.5" /> End Consultation
          </button>
        </div>
      </header>

      {/* Main two-column workspace */}
      <div className="grid flex-1 gap-4 p-4 lg:grid-cols-12">
        {/* Left: Video Canvas & Controls */}
        <section className="flex flex-col gap-3 lg:col-span-7">
          {webrtc.iceConfig && !webrtc.iceConfig.turnConfigured && (
            <div className="rounded-lg border border-amber-500/40 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
              {webrtc.iceConfig.networkNotice}
            </div>
          )}
          {(webrtc.permissionError || webrtc.error) && (
            <div className="rounded-lg border border-rose-500/40 bg-rose-950/50 px-3 py-2 text-xs text-rose-200">
              {webrtc.permissionError || webrtc.error}
            </div>
          )}

          <div className="relative flex min-h-80 flex-1 items-center justify-center overflow-hidden rounded-2xl border border-navy-800 bg-black">
            <video
              ref={remoteVideoRef}
              autoPlay
              playsInline
              className="h-full w-full object-cover"
            />
            {!webrtc.peerConnected && (
              <div className="absolute inset-0 flex flex-col items-center justify-center bg-navy-950/80 p-4 text-center">
                <p className="text-sm font-semibold text-white">
                  {consultation.status === 'rejected'
                    ? `${role === 'doctor' ? 'Patient' : 'Doctor'} declined this consultation request right now.`
                    : consultation.status === 'cancelled'
                      ? 'This consultation request was cancelled.'
                      : consultation.status === 'requested'
                        ? role === 'patient'
                          ? `Consultation requested with ${consultation.doctor_name || 'Doctor'} — waiting for acceptance before media starts...`
                          : 'Incoming direct consultation request waiting in room.'
                        : consultation.status === 'ringing'
                          ? `Ringing ${role === 'doctor' ? 'patient' : 'doctor'} — waiting for acceptance...`
                          : `Waiting for ${role === 'doctor' ? 'patient' : 'doctor'} to join live video...`}
                </p>
                <p className="mt-1 text-xs text-navy-300">
                  Real P2P WebRTC video &amp; audio stream starts automatically once both authenticated participants accept and connect.
                </p>
                {role === 'patient' && consultation.status === 'requested' && (
                  <button
                    type="button"
                    onClick={async () => {
                      await apiRequest(`/api/consultations/${consultationId}/call-respond`, {
                        method: 'POST',
                        body: JSON.stringify({ action: 'cancel', reason: 'Cancelled before answer' }),
                      })
                      navigate('/patient')
                    }}
                    className="mt-3 rounded-lg border border-rose-400/60 bg-rose-950/60 px-3 py-1.5 text-xs font-semibold text-rose-200 hover:bg-rose-900"
                  >
                    Cancel Pending Request
                  </button>
                )}
              </div>
            )}

            {/* Corner Local Video Preview */}
            <div className="absolute right-3 bottom-3 w-40 overflow-hidden rounded-xl border-2 border-teal-500/70 bg-navy-900 shadow-xl sm:w-48">
              <video
                ref={localVideoRef}
                autoPlay
                muted
                playsInline
                className="aspect-video w-full object-cover"
              />
              <span className="block bg-black/70 px-2 py-0.5 text-[10px] font-medium text-white">
                You ({role})
              </span>
            </div>

            {/* Live Caption Overlay */}
            {liveDraftCaption && (
              <div className="absolute right-4 bottom-20 left-4 mx-auto max-w-xl rounded-lg bg-black/80 px-4 py-2 text-center text-xs text-amber-200">
                <span className="font-semibold uppercase text-amber-400">Draft ISL Preview (Unconfirmed): </span>
                {liveDraftCaption}
              </div>
            )}
          </div>

          {/* Control bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-navy-800 bg-navy-900 px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={webrtc.toggleMic}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${
                  webrtc.micEnabled
                    ? 'bg-navy-800 text-white hover:bg-navy-700'
                    : 'bg-rose-600 text-white'
                }`}
              >
                {webrtc.micEnabled ? <Mic className="h-4 w-4" /> : <MicOff className="h-4 w-4" />}
                {webrtc.micEnabled ? 'Mute' : 'Unmute'}
              </button>
              <button
                type="button"
                onClick={webrtc.toggleCamera}
                className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold ${
                  webrtc.camEnabled
                    ? 'bg-navy-800 text-white hover:bg-navy-700'
                    : 'bg-rose-600 text-white'
                }`}
              >
                {webrtc.camEnabled ? <Camera className="h-4 w-4" /> : <CameraOff className="h-4 w-4" />}
                {webrtc.camEnabled ? 'Camera On' : 'Camera Off'}
              </button>

              {webrtc.videoDevices.length > 1 && (
                <div className="flex items-center gap-1 rounded-lg bg-navy-800 px-2 py-1">
                  <SwitchCamera className="h-3.5 w-3.5 text-teal-400" />
                  <select
                    aria-label="Switch camera"
                    value={webrtc.activeCameraId}
                    onChange={(e) => void webrtc.switchCamera(e.target.value)}
                    className="bg-transparent text-xs text-white focus:outline-none"
                  >
                    {webrtc.videoDevices.map((d, i) => (
                      <option key={d.deviceId} value={d.deviceId} className="text-black">
                        {d.label || `Camera ${i + 1}`}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>

            <button
              type="button"
              onClick={webrtc.reconnect}
              className="inline-flex items-center gap-1 rounded-lg border border-navy-700 bg-navy-800 px-3 py-2 text-xs font-medium text-navy-200 hover:bg-navy-700"
            >
              <RefreshCw className="h-3.5 w-3.5" /> Reconnect Peer
            </button>
          </div>
        </section>

        {/* Right: AI Communication, Transcript, Avatar, Notes & Rx */}
        <aside className="flex flex-col gap-3 rounded-2xl border border-navy-200 bg-surface-50 p-4 text-navy-900 lg:col-span-5">
          <div className="flex flex-wrap gap-1.5 border-b border-navy-200 pb-3">
            <button
              type="button"
              onClick={() => setSideTab('bridge')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                sideTab === 'bridge' ? 'bg-navy-900 text-white' : 'bg-white text-navy-700'
              }`}
            >
              Live ISL &amp; Speech Bridge
            </button>
            <button
              type="button"
              onClick={() => setSideTab('clinical')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                sideTab === 'clinical' ? 'bg-navy-900 text-white' : 'bg-white text-navy-700'
              }`}
            >
              {role === 'doctor' ? 'Notes & Prescriptions' : 'Consultation Notes'}
            </button>
            <button
              type="button"
              onClick={() => setSideTab('assistant')}
              className={`rounded-lg px-3 py-1.5 text-xs font-semibold ${
                sideTab === 'assistant' ? 'bg-navy-900 text-white' : 'bg-white text-navy-700'
              }`}
            >
              RAG Guidance
            </button>
          </div>

          {sideTab === 'bridge' && (
            <div className="space-y-3 overflow-y-auto pr-1">
              {role === 'patient' ? (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-navy-200 bg-white px-3.5 py-2 text-xs">
                    <span className="font-semibold text-navy-700">Preferred Output Language (Captions &amp; Speech):</span>
                    <select
                      aria-label="Patient preferred output language"
                      value={activePatientLang}
                      onChange={(e) => setPatientLangOverride(e.target.value)}
                      className="rounded-md border border-navy-200 bg-surface-50 px-2 py-1 text-xs font-semibold text-navy-900"
                    >
                      <option value="en">English (EN)</option>
                      <option value="hi">Hindi (HI)</option>
                      <option value="mr">Marathi (MR)</option>
                      <option value="ta">Tamil (TA)</option>
                      <option value="te">Telugu (TE)</option>
                      <option value="bn">Bengali (BN)</option>
                      <option value="gu">Gujarati (GU)</option>
                    </select>
                  </div>
                  <PatientIslComposer
                    consultationId={consultationId}
                    preferredLanguage={activePatientLang}
                    localStream={webrtc.localStream}
                    islEnabled={islEnabled}
                    onToggleIsl={setIslEnabled}
                    onMessageSent={() => void refetch()}
                  />
                  <SignAvatarPanel
                    phrase={patientCaptionPhrase}
                    language={activePatientLang}
                  />
                </>
              ) : (
                <>
                  {/* Dedicated Live Patient ISL Interpretation Panel for Doctor */}
                  <div className="rounded-xl border border-teal-200 bg-white p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-100 pb-2">
                      <h3 className="text-xs font-bold uppercase tracking-wide text-teal-800">
                        Live Patient ISL Interpretation
                      </h3>
                      <span className="rounded-full bg-surface-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-navy-700">
                        {liveIslMeta
                          ? liveIslMeta.status.replace(/_/g, ' ')
                          : webrtc.peerConnected
                            ? 'Waiting for signing'
                            : 'Initializing'}
                      </span>
                    </div>
                    {liveDraftCaption && liveIslMeta ? (
                      <div className="mt-2.5 space-y-1.5 text-xs">
                        {liveIslMeta.glossTokens.length > 0 && (
                          <p className="font-semibold text-teal-800">
                            Gloss Sequence: {liveIslMeta.glossTokens.join(' ')}
                          </p>
                        )}
                        <p className="rounded-lg bg-surface-50 p-2 text-sm font-semibold text-navy-900">
                          {liveDraftCaption}
                        </p>
                        {(liveIslMeta.clinicalAnalysis.negations || []).length > 0 && (
                          <p className="text-[11px] font-bold text-rose-700">
                            Negation Alert: {(liveIslMeta.clinicalAnalysis.negations || []).join(', ')}
                          </p>
                        )}
                        <p className="text-[11px] text-navy-500">
                          {liveIslMeta.confidenceScore !== null
                            ? `Seq Confidence: ${(liveIslMeta.confidenceScore * 100).toFixed(0)}% · `
                            : ''}
                          {liveIslMeta.uncertaintyNote || 'Unconfirmed live preview — wait for patient confirmation or verify clinically.'}
                        </p>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-navy-500">
                        When the patient signs on camera, live ISL glosses and unconfirmed English drafts appear here before clinical sign-off.
                      </p>
                    )}
                  </div>
                  <DoctorSpeechPanel
                    consultationId={consultationId}
                    patientLanguage={consultation.patient_language || 'en'}
                    onMessageSent={() => void refetch()}
                  />
                </>
              )}

              {/* Verified clinical transcript log */}
              <div className="rounded-xl border border-navy-200 bg-white p-4">
                <h3 className="text-xs font-bold uppercase tracking-wide text-navy-700">
                  Verified Consultation Transcript ({consultation.messages.length})
                </h3>
                <div className="mt-2 max-h-60 space-y-2 overflow-y-auto">
                  {consultation.messages.length === 0 ? (
                    <p className="text-xs text-navy-500">
                      Confirmed patient ISL/text messages and doctor responses will appear here.
                    </p>
                  ) : (
                    consultation.messages.map((m: ClinicalMessage) => (
                      <div
                        key={m.id}
                        className={`rounded-lg border p-2.5 text-xs ${
                          m.sender_role === 'doctor'
                            ? 'border-teal-200 bg-teal-50/40'
                            : 'border-navy-100 bg-surface-50'
                        }`}
                      >
                        <div className="flex items-center justify-between text-[11px] font-semibold text-navy-600">
                          <span>
                            {m.sender_role.toUpperCase()} &bull; {m.source_type.replace(/_/g, ' ')}
                          </span>
                          <span>{new Date(m.created_at).toLocaleTimeString()}</span>
                        </div>
                        {m.raw_prediction && (
                          <p className="mt-0.5 text-[10px] font-semibold uppercase text-teal-800">
                            Gloss / Raw: {m.raw_prediction}
                          </p>
                        )}
                        {editingMsgId === m.id ? (
                          <div className="mt-1.5 space-y-1.5">
                            <input
                              type="text"
                              value={editingMsgText}
                              onChange={(e) => setEditingMsgText(e.target.value)}
                              className="w-full rounded border border-navy-300 bg-white px-2 py-1 text-xs text-navy-900"
                            />
                            <div className="flex gap-1.5">
                              <button
                                type="button"
                                disabled={editMessageMutation.isPending || !editingMsgText.trim()}
                                onClick={() =>
                                  editMessageMutation.mutate({
                                    messageId: m.id,
                                    originalText: editingMsgText.trim(),
                                  })
                                }
                                className="rounded bg-navy-900 px-2 py-1 text-[11px] font-semibold text-white cursor-pointer"
                              >
                                Save Correction
                              </button>
                              <button
                                type="button"
                                onClick={() => setEditingMsgId(null)}
                                className="rounded border border-navy-200 bg-white px-2 py-1 text-[11px] text-navy-700 cursor-pointer"
                              >
                                Cancel
                              </button>
                            </div>
                          </div>
                        ) : (
                          <>
                            <p className="mt-1 text-sm font-medium text-navy-900">{m.original_text}</p>
                            {role === 'doctor' && m.sender_role === 'patient' && (
                              <button
                                type="button"
                                onClick={() => {
                                  setEditingMsgId(m.id)
                                  setEditingMsgText(m.original_text)
                                }}
                                className="mt-1 text-[10px] font-semibold text-teal-700 hover:underline cursor-pointer"
                              >
                                Review / Edit Clinical Text
                              </button>
                            )}
                          </>
                        )}
                        {m.translations.map((tr) => (
                          <p key={tr.id} className="mt-1 rounded bg-white px-2 py-1 text-xs text-teal-800">
                            [{tr.target_language.toUpperCase()}]: {tr.translated_text}
                          </p>
                        ))}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          )}

          {sideTab === 'clinical' && (
            <div className="space-y-4 overflow-y-auto pr-1">
              <div className="rounded-xl border border-navy-200 bg-white p-4">
                <h3 className="flex items-center gap-1.5 text-sm font-bold text-navy-900">
                  <FileText className="h-4 w-4 text-teal-600" /> Clinical Notes &amp; Summary
                </h3>
                {role === 'doctor' ? (
                  <div className="mt-3 space-y-2">
                    <textarea
                      rows={4}
                      value={notes}
                      onChange={(e) => setNotesDraft(e.target.value)}
                      placeholder="Clinical observations, differential, vitals..."
                      className="w-full rounded-lg border border-navy-200 px-3 py-2 text-xs"
                    />
                    <textarea
                      rows={2}
                      value={summary}
                      onChange={(e) => setSummaryDraft(e.target.value)}
                      placeholder="Patient-friendly summary & follow-up instructions..."
                      className="w-full rounded-lg border border-navy-200 px-3 py-2 text-xs"
                    />
                    <button
                      type="button"
                      disabled={saveNotesMutation.isPending}
                      onClick={() => saveNotesMutation.mutate()}
                      className="rounded-lg bg-navy-900 px-3.5 py-2 text-xs font-semibold text-white"
                    >
                      {saveNotesMutation.isPending ? 'Saving...' : 'Save Consultation Notes'}
                    </button>
                  </div>
                ) : (
                  <div className="mt-2 text-xs text-navy-700">
                    <p><strong>Summary:</strong> {consultation.summary || 'Pending doctor summary.'}</p>
                  </div>
                )}
              </div>

              {role === 'doctor' && (
                <form
                  onSubmit={(e) => {
                    e.preventDefault()
                    issueRxMutation.mutate()
                  }}
                  className="rounded-xl border border-navy-200 bg-white p-4 space-y-2.5"
                >
                  <h3 className="text-sm font-bold text-navy-900">Issue Verified Prescription</h3>
                  <input
                    required
                    type="text"
                    value={rxForm.medicine_name}
                    onChange={(e) => setRxForm({ ...rxForm, medicine_name: e.target.value })}
                    placeholder="Medicine name"
                    className="w-full rounded-lg border border-navy-200 px-3 py-1.5 text-xs"
                  />
                  <div className="grid grid-cols-3 gap-2">
                    <input
                      required
                      type="text"
                      value={rxForm.dosage}
                      onChange={(e) => setRxForm({ ...rxForm, dosage: e.target.value })}
                      placeholder="Dosage (500mg)"
                      className="rounded-lg border border-navy-200 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      required
                      type="text"
                      value={rxForm.frequency}
                      onChange={(e) => setRxForm({ ...rxForm, frequency: e.target.value })}
                      placeholder="Frequency (1-0-1)"
                      className="rounded-lg border border-navy-200 px-2.5 py-1.5 text-xs"
                    />
                    <input
                      required
                      type="text"
                      value={rxForm.duration}
                      onChange={(e) => setRxForm({ ...rxForm, duration: e.target.value })}
                      placeholder="Duration (5 days)"
                      className="rounded-lg border border-navy-200 px-2.5 py-1.5 text-xs"
                    />
                  </div>
                  <input
                    type="text"
                    value={rxForm.instructions}
                    onChange={(e) => setRxForm({ ...rxForm, instructions: e.target.value })}
                    placeholder="Additional clinical instructions (e.g., after meals)"
                    className="w-full rounded-lg border border-navy-200 px-3 py-1.5 text-xs"
                  />
                  {rxMessage && <p className="text-xs font-medium text-teal-700">{rxMessage}</p>}
                  <button
                    type="submit"
                    disabled={issueRxMutation.isPending}
                    className="rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                  >
                    {issueRxMutation.isPending ? 'Issuing...' : 'Review & Issue Prescription'}
                  </button>
                </form>
              )}
            </div>
          )}

          {sideTab === 'assistant' && <RagHealthcareChatbot />}
        </aside>
      </div>
    </div>
  )
}
