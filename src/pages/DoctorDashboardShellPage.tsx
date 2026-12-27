import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  Activity,
  AlertTriangle,
  Bot,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardList,
  PhoneCall,
  PhoneIncoming,
  Pill,
  QrCode,
  RefreshCw,
  Stethoscope,
  UserCheck,
  Users,
  Video,
  XCircle,
} from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../hooks/useAuth'
import { useDoctorPresence, type DoctorPresenceState } from '../hooks/useDoctorPresence'
import { apiRequest, classifyApiErrorMessage } from '../services/apiClient'
import type {
  AppointmentItem,
  ConsultationDetail,
  DoctorDashboardSummary,
  PatientQueryItem,
  PrescriptionItem,
} from '../types/telehealth'
import { BackendStatusBanner } from '../components/common/BackendStatusBanner'
import { NotificationBell } from '../components/common/NotificationBell'
import { IncomingCallBanner } from '../components/patient/IncomingCallBanner'
import { DoctorAvailabilityPanel } from '../components/doctor/DoctorAvailabilityPanel'
import { DoctorPatientsPanel } from '../components/doctor/DoctorPatientsPanel'
import { DoctorPrescriptionsPanel } from '../components/doctor/DoctorPrescriptionsPanel'
import { DoctorQrScannerPanel } from '../components/doctor/DoctorQrScannerPanel'
import { DoctorQueriesPanel } from '../components/doctor/DoctorQueriesPanel'
import { DoctorAiAssistantPanel } from '../components/doctor/DoctorAiAssistantPanel'
import { RagHealthcareChatbot } from '../components/patient/RagHealthcareChatbot'

type DoctorTab =
  | 'queue'
  | 'calls'
  | 'patients'
  | 'queries'
  | 'prescriptions'
  | 'availability'
  | 'scanner'
  | 'rag'

export function DoctorDashboardShellPage() {
  const { profile, user, signOut } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [tab, setTab] = useState<DoctorTab>('queue')
  const [invitedSessionId, setInvitedSessionId] = useState<string | null>(null)
  const [actionFeedback, setActionFeedback] = useState<string | null>(null)
  const [rescheduleTarget, setRescheduleTarget] = useState<AppointmentItem | null>(null)
  const [rescheduleDatetime, setRescheduleDatetime] = useState('')
  const [rxPatientPreselect, setRxPatientPreselect] = useState<string | null>(null)
  const [rxConsultPreselect, setRxConsultPreselect] = useState<string | null>(null)

  const presence = useDoctorPresence(Boolean(profile?.role === 'doctor' && user?.id), 'online')

  const { data: dashboard } = useQuery<DoctorDashboardSummary>({
    queryKey: ['doctor-dashboard-summary'],
    queryFn: () => apiRequest<DoctorDashboardSummary>('/api/doctors/me/dashboard'),
    refetchInterval: 30_000,
  })

  const { data: appointments = [], isLoading: loadingAppts } = useQuery<AppointmentItem[]>({
    queryKey: ['doctor-appointments'],
    queryFn: () => apiRequest<AppointmentItem[]>('/api/appointments'),
  })

  const { data: queries = [] } = useQuery<PatientQueryItem[]>({
    queryKey: ['doctor-patient-queries'],
    queryFn: () => apiRequest<PatientQueryItem[]>('/api/queries'),
  })

  const { data: prescriptions = [] } = useQuery<PrescriptionItem[]>({
    queryKey: ['doctor-prescriptions'],
    queryFn: () => apiRequest<PrescriptionItem[]>('/api/prescriptions'),
  })

  const { data: consultations = [], refetch: refetchConsultations } = useQuery<ConsultationDetail[]>({
    queryKey: ['doctor-consultations'],
    queryFn: () => apiRequest<ConsultationDetail[]>('/api/consultations'),
    refetchInterval: 20_000,
    staleTime: 5_000,
  })
  const safeConsultations = Array.isArray(consultations) ? consultations : []

  const directRespondMutation = useMutation({
    mutationFn: ({ id, action }: { id: string; action: 'accept' | 'reject' }) =>
      apiRequest(`/api/consultations/${id}/call-respond`, {
        method: 'POST',
        body: JSON.stringify({ action }),
      }),
    onSuccess: async (_, vars) => {
      await refetchConsultations()
      await queryClient.invalidateQueries({ queryKey: ['notifications'] })
      if (vars.action === 'accept') {
        navigate(`/consultation/${vars.id}`)
      } else {
        setActionFeedback('Direct consultation request declined.')
      }
    },
    onError: (err) => {
      setActionFeedback(classifyApiErrorMessage(err, 'Could not respond to direct consultation request.'))
    },
  })

  const updateApptMutation = useMutation({
    mutationFn: ({ id, status, reason }: { id: string; status: string; reason?: string }) =>
      apiRequest(`/api/appointments/${id}/status`, {
        method: 'POST',
        body: JSON.stringify({ status, reason: reason || null }),
      }),
    onSuccess: async (_, vars) => {
      setActionFeedback(`Appointment updated to ${vars.status}.`)
      await queryClient.invalidateQueries({ queryKey: ['doctor-appointments'] })
      await queryClient.invalidateQueries({ queryKey: ['doctor-dashboard-summary'] })
    },
    onError: (err) => {
      setActionFeedback(classifyApiErrorMessage(err, 'Unable to update appointment status.'))
    },
  })

  const rescheduleMutation = useMutation({
    mutationFn: ({ id, isoStart }: { id: string; isoStart: string }) =>
      apiRequest(`/api/appointments/${id}/reschedule`, {
        method: 'POST',
        body: JSON.stringify({
          new_scheduled_start: new Date(isoStart).toISOString(),
          reason: 'Rescheduled by attending clinician',
        }),
      }),
    onSuccess: async () => {
      setRescheduleTarget(null)
      setRescheduleDatetime('')
      setActionFeedback('Appointment rescheduled cleanly and patient notified.')
      await queryClient.invalidateQueries({ queryKey: ['doctor-appointments'] })
      await queryClient.invalidateQueries({ queryKey: ['doctor-dashboard-summary'] })
    },
    onError: (err) => {
      setActionFeedback(classifyApiErrorMessage(err, 'Unable to reschedule appointment.'))
    },
  })

  const ringPatientMutation = useMutation({
    mutationFn: (consultationId: string) =>
      apiRequest(`/api/consultations/${consultationId}/call-invite`, {
        method: 'POST',
      }),
    onSuccess: (_, consultationId) => {
      setInvitedSessionId(consultationId)
      window.setTimeout(() => setInvitedSessionId(null), 5000)
    },
    onError: (err) => {
      setActionFeedback(classifyApiErrorMessage(err, 'Could not ring patient.'))
    },
  })

  async function handleSignOut() {
    await presence.updatePresenceStatus('offline')
    await signOut()
  }

  const activeOrUpcoming = appointments.filter((a) =>
    ['pending', 'confirmed', 'in_progress', 'scheduled'].includes(a.status),
  )
  const pendingQueriesCount =
    dashboard?.pending_queries ??
    queries.filter((q) => ['submitted', 'received', 'under_review'].includes(q.status)).length
  const incomingCallsCount = safeConsultations.filter((c) => c.status === 'requested' || c.status === 'ringing').length
  const activeCallsCount = safeConsultations.filter((c) => ['accepted', 'connecting', 'connected', 'active'].includes(c.status)).length

  const { data: runtimeFlags } = useQuery<{ require_doctor_verification?: boolean }>({
    queryKey: ['dev-auth-status'],
    queryFn: () => apiRequest('/api/auth/dev-auth-status'),
  })
  const requireVerification = runtimeFlags?.require_doctor_verification ?? true

  const verifStatus = dashboard?.verification_status || 'verification_pending'
  const isApproved = verifStatus === 'approved' || verifStatus === 'verified'
  const recentActivity = Array.isArray(dashboard?.recent_activity) ? dashboard.recent_activity : []

  const tabs: Array<{
    id: DoctorTab
    key: string
    label: string
    icon: typeof Users
    badge?: number
    badgeTone?: 'emerald' | 'blue'
  }> = [
    { id: 'queue', key: 'queue', label: 'Overview', icon: Users },
    {
      id: 'calls',
      key: 'video-calls',
      label: 'Video Consultations',
      icon: Video,
    },
    {
      id: 'calls',
      key: 'incoming-calls',
      label: 'Incoming Calls',
      icon: PhoneIncoming,
      badge: incomingCallsCount > 0 ? incomingCallsCount : undefined,
      badgeTone: 'emerald',
    },
    {
      id: 'calls',
      key: 'active-calls',
      label: 'Active Consultations',
      icon: Activity,
      badge: activeCallsCount > 0 ? activeCallsCount : undefined,
      badgeTone: 'blue',
    },
    { id: 'patients', key: 'patients', label: 'Patient Records', icon: UserCheck },
    { id: 'queries', key: 'queries', label: `Patient Requests (${pendingQueriesCount})`, icon: ClipboardList },
    { id: 'prescriptions', key: 'prescriptions', label: `Prescriptions (${dashboard?.total_prescriptions ?? prescriptions.length})`, icon: Pill },
    { id: 'availability', key: 'availability', label: 'Availability & Slots', icon: CalendarClock },
    { id: 'scanner', key: 'scanner', label: 'QR Scanner', icon: QrCode },
    { id: 'rag', key: 'rag', label: 'AI Clinical Assistant', icon: Bot },
  ]

  return (
    <div className="min-h-screen bg-surface-50">
      <div className="mx-auto grid min-h-screen max-w-[1440px] lg:grid-cols-[260px_1fr]">
        {/* Persistent Doctor Portal SaaS Sidebar */}
        <aside className="border-b border-navy-100 bg-white p-4 lg:border-r lg:border-b-0">
          <div className="mb-5 flex items-center gap-2.5 border-b border-navy-100 pb-4">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-navy-900 text-white">
              <Stethoscope className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="truncate text-sm font-bold text-navy-900">SanketCare</p>
              <p className="truncate text-[11px] font-medium text-teal-700">Doctor Portal</p>
            </div>
          </div>

          <nav aria-label="Doctor Portal Navigation" className="flex flex-wrap gap-1.5 lg:flex-col lg:gap-1">
            {tabs.map((item) => {
              const Icon = item.icon
              const active =
                item.key === 'incoming-calls' || item.key === 'active-calls'
                  ? false
                  : tab === item.id
              const highlightCall = item.key === 'incoming-calls' && incomingCallsCount > 0
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTab(item.id)}
                  className={`flex items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs font-semibold transition cursor-pointer ${
                    active
                      ? 'bg-blue-600 text-white shadow-xs'
                      : highlightCall
                        ? 'border border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100'
                        : 'text-slate-700 hover:bg-blue-50 hover:text-blue-900'
                  }`}
                >
                  <span className="flex items-center gap-2.5">
                    <Icon className="h-4 w-4 shrink-0" />
                    <span>{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span
                      className={`rounded-full px-1.5 py-0.5 text-[10px] font-bold text-white ${
                        item.badgeTone === 'emerald' ? 'bg-emerald-600' : 'bg-blue-500'
                      }`}
                    >
                      {item.badge}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>
        </aside>

        {/* Main Workspace */}
        <div className="flex min-w-0 flex-col">
          <header className="sticky top-0 z-20 border-b border-navy-100 bg-white/95 px-4 py-3.5 backdrop-blur-sm sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h1 className="flex flex-wrap items-center gap-2 text-base font-bold text-navy-900 sm:text-lg">
                  <span>{profile?.full_name || user?.email || 'Clinician'}</span>
                  {(user?.email?.endsWith('@med04.local') || (profile?.full_name || '').includes('Test Profile')) && (
                    <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                      DEMO / TEST DOCTOR
                    </span>
                  )}
                </h1>
                <p className="text-[11px] text-navy-500">
                  Verification:{' '}
                  <strong className={isApproved ? 'text-teal-700' : 'text-amber-700'}>
                    {verifStatus.replace(/_/g, ' ').toUpperCase()}
                  </strong>
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() =>
                    void presence.updatePresenceStatus(
                      presence.availabilityStatus === 'offline' ? 'online' : 'offline',
                    )
                  }
                  className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition cursor-pointer ${
                    presence.availabilityStatus === 'offline'
                      ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                      : 'border border-navy-200 bg-white text-navy-700 hover:bg-surface-50'
                  }`}
                >
                  {presence.availabilityStatus === 'offline' ? 'Go Online' : 'Go Offline'}
                </button>
                <label className="flex items-center gap-1.5 rounded-lg border border-navy-200 bg-surface-50 px-2.5 py-1.5 text-xs font-semibold text-navy-800">
                  <span
                    className={`h-2 w-2 rounded-full ${
                      presence.availabilityStatus === 'offline'
                        ? 'bg-slate-400'
                        : presence.availabilityStatus === 'busy' || presence.availabilityStatus === 'in_call'
                          ? 'bg-rose-500'
                          : presence.availabilityStatus === 'away'
                            ? 'bg-amber-500'
                            : 'bg-emerald-500'
                    }`}
                  />
                  <select
                    aria-label="Clinician presence status"
                    value={presence.availabilityStatus}
                    onChange={(e) => void presence.updatePresenceStatus(e.target.value as DoctorPresenceState)}
                    className="bg-transparent text-xs font-semibold focus:outline-none cursor-pointer"
                  >
                    <option value="online">Online</option>
                    <option value="available">Available Now</option>
                    <option value="busy">Busy</option>
                    <option value="in_call">In Call</option>
                    <option value="away">Away</option>
                    <option value="offline">Appear Offline</option>
                  </select>
                </label>
                <NotificationBell />
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="rounded-lg border border-navy-200 px-3 py-1.5 text-xs font-semibold text-navy-700 hover:bg-surface-50 cursor-pointer"
                >
                  Sign Out
                </button>
              </div>
            </div>
          </header>

          <main className="mx-auto w-full max-w-6xl space-y-5 px-4 py-6 sm:px-6">
        <BackendStatusBanner />
        <IncomingCallBanner role="doctor" />

        {dashboard && !isApproved && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
            <span className="flex items-center gap-2 font-semibold">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
              {requireVerification
                ? `Your clinician profile is currently ${verifStatus.replace(/_/g, ' ')}. Upload credentials under Live Availability & Slots while awaiting administrator approval.`
                : `Development Mode Active: Licence verification check is relaxed locally — your profile IS visible to patients and can accept calls and bookings right now. (Status: ${verifStatus.replace(/_/g, ' ')})`}
            </span>
            <button
              type="button"
              onClick={() => setTab('availability')}
              className="rounded-lg border border-amber-300 bg-white px-3 py-1 font-semibold hover:bg-amber-100 cursor-pointer"
            >
              Open Verification Profile
            </button>
          </div>
        )}

        {tab === 'queue' && (
          <div className="space-y-6">
            {/* Real DB-backed KPI Metrics Grid */}
            <div className="grid gap-3 sm:grid-cols-4">
              <div className="rounded-xl border border-navy-200 bg-white p-4">
                <p className="text-[11px] font-semibold uppercase text-navy-500">Assigned Patients</p>
                <p className="mt-1 text-2xl font-bold text-navy-900">
                  {dashboard?.total_assigned_patients ?? 0}
                </p>
              </div>
              <div className="rounded-xl border border-navy-200 bg-white p-4">
                <p className="text-[11px] font-semibold uppercase text-navy-500">Today / Upcoming</p>
                <p className="mt-1 text-2xl font-bold text-navy-900">
                  {dashboard?.todays_appointments ?? 0}{' '}
                  <span className="text-sm font-medium text-navy-500">
                    / {dashboard?.upcoming_appointments ?? activeOrUpcoming.length}
                  </span>
                </p>
              </div>
              <div className="rounded-xl border border-navy-200 bg-white p-4">
                <p className="text-[11px] font-semibold uppercase text-navy-500">Pending Queries</p>
                <p className="mt-1 text-2xl font-bold text-teal-700">{pendingQueriesCount}</p>
              </div>
              <div className="rounded-xl border border-navy-200 bg-white p-4">
                <p className="text-[11px] font-semibold uppercase text-navy-500">Completed / Rx Issued</p>
                <p className="mt-1 text-2xl font-bold text-navy-900">
                  {dashboard?.completed_consultations ?? 0}{' '}
                  <span className="text-sm font-medium text-navy-500">
                    / {dashboard?.total_prescriptions ?? prescriptions.length} Rx
                  </span>
                </p>
              </div>
            </div>

            {actionFeedback && (
              <div role="status" className="rounded-lg border border-teal-200 bg-teal-50 px-4 py-2.5 text-xs font-semibold text-teal-900">
                {actionFeedback}
              </div>
            )}

            {safeConsultations.some((c) => c.status === 'requested') && (
              <section className="rounded-xl border border-teal-300 bg-teal-50/40 p-5">
                <h2 className="flex items-center gap-2 text-sm font-bold text-navy-900">
                  <PhoneCall className="h-4 w-4 text-teal-700" />
                  Incoming Patient Consultation Requests
                </h2>
                <div className="mt-3 space-y-2.5">
                  {safeConsultations
                    .filter((c) => c.status === 'requested')
                    .map((req) => (
                      <div
                        key={req.id}
                        className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-200 bg-white p-3.5"
                      >
                        <div>
                          <p className="text-sm font-bold text-navy-900">
                            {req.patient_name || 'Patient'} ({req.patient_language.toUpperCase()})
                            {req.appointment_id && (
                              <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                                DEMO INSTANT BOOKING
                              </span>
                            )}
                          </p>
                          <p className="text-xs text-navy-600">
                            Mode: {(req.consultation_mode || 'isl_assisted_video').replace(/_/g, ' ')}
                            {req.request_note ? ` • ${req.request_note}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={directRespondMutation.isPending}
                            onClick={() => directRespondMutation.mutate({ id: req.id, action: 'accept' })}
                            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" /> Accept &amp; Join Call
                          </button>
                          <button
                            type="button"
                            disabled={directRespondMutation.isPending}
                            onClick={() => directRespondMutation.mutate({ id: req.id, action: 'reject' })}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Reject
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              </section>
            )}

            <div className="grid gap-6 lg:grid-cols-3">
              {/* Incoming & Scheduled Appointments */}
              <section className="rounded-xl border border-navy-200 bg-white p-6 lg:col-span-2">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-100 pb-3">
                  <h2 className="text-base font-bold text-navy-900">
                    Appointments &amp; Consultation Queue
                  </h2>
                  <span className="text-xs text-navy-500">
                    {dashboard?.active_availability_windows ?? 0} active availability rule(s)
                  </span>
                </div>

                {loadingAppts ? (
                  <p className="mt-4 text-xs text-navy-500">Loading appointments...</p>
                ) : appointments.length === 0 ? (
                  <p className="mt-4 text-xs text-navy-500">
                    No appointments scheduled yet. Configure open windows under{' '}
                    <strong>Profile, Verification &amp; Availability</strong> so patients can book slots.
                  </p>
                ) : (
                  <div className="mt-4 space-y-3">
                    {appointments.map((appt) => {
                      const canAct = ['pending', 'confirmed', 'in_progress', 'scheduled'].includes(appt.status)
                      return (
                        <div
                          key={appt.id}
                          className="rounded-xl border border-navy-100 bg-surface-50 p-4"
                        >
                          <div className="flex flex-wrap items-start justify-between gap-3">
                            <div>
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-bold text-navy-900">
                                  {appt.patient_name || 'Patient'}
                                </span>
                                <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold uppercase text-teal-700">
                                  {appt.status}
                                </span>
                                <span className="rounded bg-white px-2 py-0.5 text-[11px] text-navy-600">
                                  Lang: {appt.preferred_language.toUpperCase()}
                                </span>
                                {appt.consultation_mode && (
                                  <span className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800">
                                    {appt.consultation_mode.replace(/_/g, ' ')}
                                  </span>
                                )}
                              </div>
                              <p className="mt-1 text-xs text-navy-600">
                                {new Date(appt.scheduled_start).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                                {appt.reason ? ` • ${appt.reason}` : ''}
                              </p>
                            </div>

                            <div className="flex flex-wrap items-center gap-1.5">
                              {appt.status === 'pending' && (
                                <button
                                  type="button"
                                  onClick={() => updateApptMutation.mutate({ id: appt.id, status: 'confirmed' })}
                                  className="inline-flex items-center gap-1 rounded-lg bg-navy-900 px-2.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                                >
                                  <Check className="h-3.5 w-3.5" /> Accept
                                </button>
                              )}
                              {appt.consultation_id && canAct && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => ringPatientMutation.mutate(appt.consultation_id!)}
                                    className="inline-flex items-center gap-1 rounded-lg border border-teal-600 bg-white px-2.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 cursor-pointer"
                                  >
                                    <PhoneCall className="h-3.5 w-3.5" />
                                    {invitedSessionId === appt.consultation_id ? 'Patient Notified' : 'Ring Patient'}
                                  </button>
                                  <Link
                                    to={`/consultation/${appt.consultation_id}`}
                                    className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                                  >
                                    <Video className="h-3.5 w-3.5" /> Start Video Workspace
                                  </Link>
                                </>
                              )}
                              {canAct && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setRescheduleTarget(appt)
                                      setRescheduleDatetime(new Date(appt.scheduled_start).toISOString().slice(0, 16))
                                    }}
                                    className="inline-flex items-center gap-1 rounded-lg border border-navy-200 bg-white px-2.5 py-1.5 text-xs font-medium text-navy-700 cursor-pointer"
                                  >
                                    <RefreshCw className="h-3 w-3" /> Reschedule
                                  </button>
                                  {appt.status !== 'pending' && (
                                    <button
                                      type="button"
                                      onClick={() => updateApptMutation.mutate({ id: appt.id, status: 'completed' })}
                                      className="inline-flex items-center gap-1 rounded-lg border border-navy-200 bg-white px-2.5 py-1.5 text-xs font-medium text-navy-800 cursor-pointer"
                                    >
                                      <CheckCircle2 className="h-3.5 w-3.5" /> Complete
                                    </button>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      updateApptMutation.mutate({
                                        id: appt.id,
                                        status: appt.status === 'pending' ? 'rejected' : 'cancelled',
                                        reason: appt.status === 'pending' ? 'Declined by doctor' : 'Cancelled by doctor',
                                      })
                                    }
                                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-medium text-rose-700 cursor-pointer"
                                  >
                                    <XCircle className="h-3.5 w-3.5" /> {appt.status === 'pending' ? 'Reject' : 'Cancel'}
                                  </button>
                                </>
                              )}
                            </div>
                          </div>

                          {rescheduleTarget?.id === appt.id && (
                            <div className="mt-3 flex flex-wrap items-center gap-2 rounded-lg border border-navy-200 bg-white p-3">
                              <input
                                type="datetime-local"
                                value={rescheduleDatetime}
                                onChange={(e) => setRescheduleDatetime(e.target.value)}
                                className="rounded border border-navy-200 px-2.5 py-1 text-xs"
                              />
                              <button
                                type="button"
                                disabled={!rescheduleDatetime || rescheduleMutation.isPending}
                                onClick={() =>
                                  rescheduleMutation.mutate({ id: appt.id, isoStart: rescheduleDatetime })
                                }
                                className="rounded bg-navy-900 px-3 py-1 text-xs font-semibold text-white cursor-pointer"
                              >
                                Save New Slot
                              </button>
                              <button
                                type="button"
                                onClick={() => setRescheduleTarget(null)}
                                className="rounded border border-navy-200 px-2.5 py-1 text-xs text-navy-600 cursor-pointer"
                              >
                                Close
                              </button>
                            </div>
                          )}
                        </div>
                      )
                    })}
                  </div>
                )}
              </section>

              {/* Recent Clinical Activity Feed */}
              <section className="rounded-xl border border-navy-200 bg-white p-5">
                <h3 className="flex items-center gap-2 border-b border-navy-100 pb-3 text-sm font-bold text-navy-900">
                  <Activity className="h-4 w-4 text-teal-600" />
                  Recent Activity &amp; Alerts
                </h3>
                {recentActivity.length === 0 ? (
                  <p className="mt-4 text-xs text-navy-500">
                    New appointment alerts, patient queries, and call updates will appear here in real time.
                  </p>
                ) : (
                  <div className="mt-3 space-y-2.5">
                    {recentActivity.map((act) => (
                      <div key={act.id} className="rounded-lg border border-navy-100 bg-surface-50 p-3 text-xs">
                        <p className="font-semibold text-navy-900">{act.title}</p>
                        <p className="mt-0.5 text-navy-600">{act.description}</p>
                        <p className="mt-1 text-[10px] text-navy-400">
                          {new Date(act.timestamp).toLocaleString()}
                        </p>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </div>
        )}

        {tab === 'calls' && (
          <div className="space-y-6">
            <section className="rounded-xl border border-teal-200 bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-100 pb-3">
                <div>
                  <h2 className="flex items-center gap-2 text-lg font-bold text-navy-900">
                    <PhoneCall className="h-5 w-5 text-teal-600" />
                    Incoming Video Consultation Calls ({incomingCallsCount})
                  </h2>
                  <p className="text-xs text-navy-500">
                    Accept or reject live CALL NOW and DEMO INSTANT BOOKING requests in real time.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void refetchConsultations()}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-navy-200 px-3 py-1.5 text-xs font-semibold text-navy-700 hover:bg-surface-50 cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" /> Refresh Calls
                </button>
              </div>
              {incomingCallsCount === 0 ? (
                <p className="mt-4 text-xs text-navy-500">
                  No incoming calls ringing right now. Keep your presence set to <strong>Online</strong> so patients can reach you via CALL NOW.
                </p>
              ) : (
                <div className="mt-4 space-y-3">
                  {safeConsultations
                    .filter((c) => c.status === 'requested' || c.status === 'ringing')
                    .map((req) => (
                      <div key={req.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-300 bg-teal-50/50 p-4">
                        <div>
                          <p className="text-sm font-bold text-navy-900">
                            {req.patient_name || 'Patient'} ({req.patient_language.toUpperCase()})
                            <span className="ml-2 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                              {req.appointment_id ? 'DEMO INSTANT BOOKING' : 'CALL NOW'}
                            </span>
                          </p>
                          <p className="text-xs text-navy-600">
                            Mode: {(req.consultation_mode || 'isl_assisted_video').replace(/_/g, ' ')}
                            {req.request_note ? ` • ${req.request_note}` : ''}
                          </p>
                        </div>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={directRespondMutation.isPending}
                            onClick={() => directRespondMutation.mutate({ id: req.id, action: 'accept' })}
                            className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                          >
                            <Check className="h-3.5 w-3.5" /> Accept &amp; Join Call
                          </button>
                          <button
                            type="button"
                            disabled={directRespondMutation.isPending}
                            onClick={() => directRespondMutation.mutate({ id: req.id, action: 'reject' })}
                            className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3.5 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                          >
                            <XCircle className="h-3.5 w-3.5" /> Reject
                          </button>
                        </div>
                      </div>
                    ))}
                </div>
              )}
            </section>

            <section className="rounded-xl border border-navy-200 bg-white p-6">
              <h3 className="flex items-center gap-2 text-base font-bold text-navy-900">
                <Video className="h-4 w-4 text-teal-600" />
                Active &amp; Recent Video Consultations ({safeConsultations.length})
              </h3>
              {safeConsultations.length === 0 ? (
                <p className="mt-3 text-xs text-navy-500">No video consultations yet.</p>
              ) : (
                <div className="mt-3 space-y-2.5">
                  {safeConsultations.map((c) => (
                    <div key={c.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-navy-100 bg-surface-50 p-3.5 text-xs">
                      <div>
                        <p className="font-bold text-navy-900">
                          {c.patient_name || 'Patient'} &bull;{' '}
                          <span className="uppercase text-teal-700">{c.status.replace(/_/g, ' ')}</span>
                        </p>
                        <p className="text-navy-500">
                          {c.appointment_id ? 'Booked Consultation' : 'Instant CALL NOW'} &bull;{' '}
                          {new Date(c.requested_at || c.started_at || c.created_at || '').toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                        </p>
                      </div>
                      <Link
                        to={`/consultation/${c.id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-1.5 font-semibold text-white hover:bg-navy-800 no-underline"
                      >
                        <Video className="h-3.5 w-3.5" /> Open Room
                      </Link>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>
        )}

        {tab === 'patients' && (
          <DoctorPatientsPanel
            onIssuePrescription={(patId, consultId) => {
              setRxPatientPreselect(patId)
              setRxConsultPreselect(consultId)
              setTab('prescriptions')
            }}
          />
        )}
        {tab === 'queries' && <DoctorQueriesPanel />}
        {tab === 'prescriptions' && (
          <DoctorPrescriptionsPanel
            preselectedPatientId={rxPatientPreselect}
            preselectedConsultationId={rxConsultPreselect}
          />
        )}
        {tab === 'availability' && <DoctorAvailabilityPanel />}
        {tab === 'scanner' && <DoctorQrScannerPanel />}
        {tab === 'rag' && (
          <div className="space-y-6">
            <DoctorAiAssistantPanel
              onOpenRxTab={(patId, consultId) => {
                setRxPatientPreselect(patId)
                setRxConsultPreselect(consultId ?? null)
                setTab('prescriptions')
              }}
            />
            <RagHealthcareChatbot />
          </div>
        )}
          </main>
        </div>
      </div>
    </div>
  )
}
