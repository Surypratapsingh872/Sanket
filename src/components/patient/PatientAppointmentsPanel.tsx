import { useEffect, useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  BadgeCheck,
  Calendar,
  Clock,
  MessageSquarePlus,
  Search,
  Stethoscope,
  Video,
  XCircle,
} from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { apiFetchBlob, apiRequest, classifyApiErrorMessage } from '../../services/apiClient'
import type {
  AppointmentItem,
  BookableSlot,
  ConsultationDetail,
  DoctorPublicSummary,
} from '../../types/telehealth'

interface PatientAppointmentsPanelProps {
  onPushQueryToDoctor?: (doctorId: string) => void
}

const MODE_LABELS: Record<string, string> = {
  video: 'Standard Video',
  isl_assisted_video: 'ISL Assisted Video',
  audio: 'Audio Call',
}

function DoctorAvatar({
  doctorId,
  hasAvatar,
  name,
}: {
  doctorId: string
  hasAvatar?: boolean
  name: string | null
}) {
  const [src, setSrc] = useState<string | null>(null)
  useEffect(() => {
    if (!hasAvatar) return
    let active = true
    let url: string | null = null
    void apiFetchBlob(`/api/doctors/${doctorId}/avatar`)
      .then((blob) => {
        if (!active) return
        url = URL.createObjectURL(blob)
        setSrc(url)
      })
      .catch(() => {})
    return () => {
      active = false
      if (url) URL.revokeObjectURL(url)
    }
  }, [doctorId, hasAvatar])

  if (!hasAvatar || !src) {
    return (
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-navy-200 bg-white text-teal-700">
        <Stethoscope className="h-5 w-5" />
      </div>
    )
  }
  return (
    <img
      src={src}
      alt={name || 'Doctor portrait'}
      className="h-10 w-10 shrink-0 rounded-full border border-navy-200 object-cover"
    />
  )
}

export function PatientAppointmentsPanel({
  onPushQueryToDoctor,
}: PatientAppointmentsPanelProps) {
  const { profile } = useAuth()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [startingCallId, setStartingCallId] = useState<string | null>(null)
  const [search, setSearch] = useState('')
  const [specializationFilter, setSpecializationFilter] = useState('')
  const [languageFilter, setLanguageFilter] = useState('')
  const [modeFilter, setModeFilter] = useState('')
  const [onlineOnly, setOnlineOnly] = useState(false)
  const [followedOnly, setFollowedOnly] = useState(false)
  const [directReason, setDirectReason] = useState('')
  const [profileDetailDocId, setProfileDetailDocId] = useState<string | null>(null)

  const [selectedDoctor, setSelectedDoctor] = useState<DoctorPublicSummary | null>(null)
  const [selectedDate, setSelectedDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [chosenSlot, setChosenSlot] = useState<BookableSlot | null>(null)
  const [consultationMode, setConsultationMode] = useState('isl_assisted_video')
  const [reason, setReason] = useState('')
  const [language, setLanguage] = useState(profile?.preferred_language || 'en')
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [apptFilter, setApptFilter] = useState<'upcoming' | 'past' | 'cancelled'>('upcoming')
  const [renderNowMs] = useState(() => Date.now())

  const doctorQueryUrl = (() => {
    const params = new URLSearchParams()
    if (search.trim()) params.set('q', search.trim())
    if (specializationFilter.trim()) params.set('specialization', specializationFilter.trim())
    if (languageFilter) params.set('language', languageFilter)
    if (modeFilter) params.set('consultation_mode', modeFilter)
    if (onlineOnly) params.set('online_only', 'true')
    const qs = params.toString()
    return qs ? `/api/doctors/verified?${qs}` : '/api/doctors/verified'
  })()

  const {
    data: doctors = [],
    isLoading: loadingDocs,
    error: docsError,
    refetch: refetchDocs,
  } = useQuery<DoctorPublicSummary[]>({
    queryKey: ['verified-doctors', search, specializationFilter, languageFilter, modeFilter, onlineOnly],
    queryFn: () => apiRequest<DoctorPublicSummary[]>(doctorQueryUrl),
    refetchInterval: 30_000,
  })

  const { data: inspectedDoctor } = useQuery<DoctorPublicSummary>({
    queryKey: ['verified-doctor-detail', profileDetailDocId],
    enabled: Boolean(profileDetailDocId),
    queryFn: () => apiRequest<DoctorPublicSummary>(`/api/doctors/${profileDetailDocId}`),
  })

  const {
    data: slots = [],
    isFetching: loadingSlots,
    error: slotsError,
  } = useQuery<BookableSlot[]>({
    queryKey: ['doctor-slots', selectedDoctor?.id, selectedDate],
    enabled: Boolean(selectedDoctor?.id && selectedDate),
    queryFn: () =>
      apiRequest<BookableSlot[]>(
        `/api/doctors/${selectedDoctor!.id}/slots?target_date=${selectedDate}`,
      ),
  })

  const {
    data: appointments = [],
    isLoading: loadingAppts,
    error: apptsError,
    refetch: refetchAppts,
  } = useQuery<AppointmentItem[]>({
    queryKey: ['my-appointments'],
    queryFn: () => apiRequest<AppointmentItem[]>('/api/appointments'),
  })

  const { data: consultations = [], refetch: refetchConsultations } = useQuery<ConsultationDetail[]>({
    queryKey: ['my-consultations'],
    queryFn: () => apiRequest<ConsultationDetail[]>('/api/consultations'),
    refetchInterval: 20_000,
    staleTime: 5_000,
  })
  const safeConsultations = Array.isArray(consultations) ? consultations : []

  const { data: runtimeFlags } = useQuery<{ demo_instant_consultation?: boolean }>({
    queryKey: ['dev-auth-status'],
    queryFn: () => apiRequest('/api/auth/dev-auth-status'),
  })
  const demoInstantEnabled = Boolean(runtimeFlags?.demo_instant_consultation)

  const followMutation = useMutation({
    mutationFn: ({ doctorId, follow }: { doctorId: string; follow: boolean }) =>
      apiRequest(`/api/doctors/${doctorId}/follow`, {
        method: follow ? 'POST' : 'DELETE',
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['verified-doctors'] })
      await queryClient.invalidateQueries({ queryKey: ['verified-doctor-detail'] })
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: classifyApiErrorMessage(err, 'Unable to update doctor follow preference.'),
      })
    },
  })

  const callNowMutation = useMutation({
    mutationFn: ({ doctorId, mode }: { doctorId: string; mode: string }) =>
      apiRequest<ConsultationDetail>(`/api/doctors/${doctorId}/call-now`, {
        method: 'POST',
        body: JSON.stringify({
          consultation_mode: mode,
          reason: directReason.trim() || null,
        }),
      }),
    onSuccess: async (created) => {
      setDirectReason('')
      await refetchConsultations()
      navigate(`/consultation/${created.id}`)
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: classifyApiErrorMessage(err, 'Doctor is offline or unavailable for CALL NOW right now.'),
      })
    },
  })

  const directCallMutation = useMutation({
    mutationFn: ({ doctorId, mode }: { doctorId: string; mode: string }) =>
      apiRequest<ConsultationDetail>(`/api/doctors/${doctorId}/call-request`, {
        method: 'POST',
        body: JSON.stringify({
          consultation_mode: mode,
          reason: directReason.trim() || null,
        }),
      }),
    onSuccess: async (created) => {
      setDirectReason('')
      setFeedback({
        type: 'ok',
        text: `Direct consultation request sent to ${created.doctor_name || 'your followed doctor'} (Status: REQUESTED). Waiting for doctor acceptance.`,
      })
      await refetchConsultations()
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: classifyApiErrorMessage(err, 'Unable to send direct call request.'),
      })
    },
  })

  const cancelDirectMutation = useMutation({
    mutationFn: (consultationId: string) =>
      apiRequest(`/api/consultations/${consultationId}/call-respond`, {
        method: 'POST',
        body: JSON.stringify({ action: 'cancel', reason: 'Cancelled by patient' }),
      }),
    onSuccess: async () => {
      await refetchConsultations()
    },
  })

  const bookAndStartMutation = useMutation({
    mutationFn: async () => {
      if (!selectedDoctor || !chosenSlot) {
        throw new Error('Select a verified doctor and an available slot first.')
      }
      return apiRequest<{
        consultation_id: string
        duration_minutes: number
        demo_instant_mode: boolean
      }>('/api/appointments/book-and-start', {
        method: 'POST',
        body: JSON.stringify({
          doctor_id: selectedDoctor.id,
          scheduled_start: chosenSlot.start_at,
          scheduled_end: chosenSlot.end_at,
          consultation_mode: consultationMode,
          reason: reason.trim() || null,
          preferred_language: language,
        }),
      })
    },
    onSuccess: async (res) => {
      setChosenSlot(null)
      setReason('')
      await queryClient.invalidateQueries({ queryKey: ['my-appointments'] })
      await queryClient.invalidateQueries({ queryKey: ['doctor-slots'] })
      await refetchConsultations()
      navigate(`/consultation/${res.consultation_id}`)
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: classifyApiErrorMessage(err, 'Unable to book and start instant consultation.'),
      })
    },
  })

  const bookMutation = useMutation({
    mutationFn: async () => {
      if (!selectedDoctor || !chosenSlot) {
        throw new Error('Select a verified doctor and an available slot first.')
      }
      return apiRequest<AppointmentItem>('/api/appointments', {
        method: 'POST',
        body: JSON.stringify({
          doctor_id: selectedDoctor.id,
          scheduled_start: chosenSlot.start_at,
          scheduled_end: chosenSlot.end_at,
          consultation_mode: consultationMode,
          reason: reason.trim() || null,
          preferred_language: language,
        }),
      })
    },
    onSuccess: async () => {
      setFeedback({
        type: 'ok',
        text: 'Appointment persisted and confirmed! Use Join Video Call from your upcoming schedule when ready.',
      })
      setChosenSlot(null)
      setReason('')
      await queryClient.invalidateQueries({ queryKey: ['my-appointments'] })
      await queryClient.invalidateQueries({ queryKey: ['doctor-slots'] })
    },
    onError: (err) => {
      setFeedback({
        type: 'err',
        text: classifyApiErrorMessage(err, 'Unable to book slot.'),
      })
    },
  })

  const cancelMutation = useMutation({
    mutationFn: (appointmentId: string) =>
      apiRequest(`/api/appointments/${appointmentId}/status`, {
        method: 'POST',
        body: JSON.stringify({ status: 'cancelled', reason: 'Cancelled by patient' }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['my-appointments'] })
      await queryClient.invalidateQueries({ queryKey: ['doctor-slots'] })
    },
  })

  const filteredAppointments = appointments.filter((appt) => {
    if (apptFilter === 'cancelled') {
      return appt.status === 'cancelled' || appt.status === 'rejected'
    }
    if (apptFilter === 'past') {
      return appt.status === 'completed'
    }
    return ['pending', 'confirmed', 'in_progress', 'scheduled', 'rescheduled'].includes(appt.status)
  })

  const doctorModes = selectedDoctor?.consultation_modes?.length
    ? selectedDoctor.consultation_modes
    : ['video', 'isl_assisted_video', 'audio']

  return (
    <div className="space-y-6">
      {/* Verified Doctor Discovery + Slot Booking */}
      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-100 pb-4">
          <div>
            <h2 className="text-lg font-bold text-navy-900">
              Verified Doctor Discovery &amp; Booking
            </h2>
            <p className="text-xs text-navy-500">
              Only administrator-verified clinicians appear here. Double-booking is prevented server-side.
            </p>
          </div>
        </div>

        {/* Multi-criteria filters */}
        <div className="mt-4 grid gap-3 sm:grid-cols-4">
          <div className="relative">
            <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-navy-400" />
            <input
              type="search"
              aria-label="Search verified doctor by name or keyword"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Doctor name or keyword..."
              className="w-full rounded-lg border border-navy-200 py-2 pr-3 pl-9 text-xs text-navy-900"
            />
          </div>
          <input
            type="text"
            aria-label="Filter by specialization"
            value={specializationFilter}
            onChange={(e) => setSpecializationFilter(e.target.value)}
            placeholder="Specialization (e.g., General Medicine)"
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-xs text-navy-900"
          />
          <select
            aria-label="Filter by spoken language"
            value={languageFilter}
            onChange={(e) => setLanguageFilter(e.target.value)}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-xs text-navy-900"
          >
            <option value="">All Languages</option>
            <option value="en">English (EN)</option>
            <option value="hi">Hindi (HI)</option>
            <option value="mr">Marathi (MR)</option>
            <option value="ta">Tamil (TA)</option>
            <option value="te">Telugu (TE)</option>
            <option value="bn">Bengali (BN)</option>
          </select>
          <select
            aria-label="Filter by consultation mode"
            value={modeFilter}
            onChange={(e) => setModeFilter(e.target.value)}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-xs text-navy-900"
          >
            <option value="">All Consultation Modes</option>
            <option value="isl_assisted_video">ISL Assisted Video</option>
            <option value="video">Standard Video</option>
            <option value="audio">Audio Only</option>
          </select>
        </div>
        {feedback && (
          <p
            role={feedback.type === 'err' ? 'alert' : 'status'}
            className={`mt-3 rounded-lg border px-3 py-2 text-xs font-medium ${
              feedback.type === 'err'
                ? 'border-rose-200 bg-rose-50 text-rose-800'
                : 'border-teal-200 bg-teal-50 text-teal-800'
            }`}
          >
            {feedback.text}
          </p>
        )}
        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <label className="inline-flex items-center gap-2 text-xs font-medium text-navy-700 cursor-pointer">
              <input
                type="checkbox"
                checked={onlineOnly}
                onChange={(e) => setOnlineOnly(e.target.checked)}
              />
              Show online clinicians only
            </label>
            <label className="inline-flex items-center gap-2 text-xs font-medium text-teal-800 cursor-pointer">
              <input
                type="checkbox"
                checked={followedOnly}
                onChange={(e) => setFollowedOnly(e.target.checked)}
              />
              Followed doctors only
            </label>
          </div>
          <input
            type="text"
            value={directReason}
            onChange={(e) => setDirectReason(e.target.value)}
            placeholder="Optional note for direct call request..."
            className="w-full max-w-xs rounded-lg border border-navy-200 px-3 py-1.5 text-xs text-navy-900"
          />
        </div>

        {loadingDocs ? (
          <p className="py-8 text-center text-xs text-navy-500">Loading administrator-verified doctors...</p>
        ) : docsError ? (
          <div role="alert" className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {classifyApiErrorMessage(docsError, 'Failed to fetch verified doctors.')}
            </span>
            <button
              type="button"
              onClick={() => void refetchDocs()}
              className="rounded border border-rose-300 bg-white px-3 py-1 font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : doctors.length === 0 ? (
          <div className="mt-4 rounded-xl border border-amber-200 bg-amber-50/50 p-6 text-center">
            <p className="text-sm font-semibold text-navy-900">
              No certified doctors available matching your criteria
            </p>
            <p className="mt-1 text-xs text-navy-600">
              A clinic administrator must provision and verify doctor profiles before clinicians become publicly discoverable for appointments or queries.
            </p>
          </div>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {doctors
              .filter((doc) => !followedOnly || doc.is_following)
              .map((doc) => {
              const selected = selectedDoctor?.id === doc.id
              const modes = doc.consultation_modes?.length
                ? doc.consultation_modes
                : ['video', 'isl_assisted_video']
              return (
                <div
                  key={doc.id}
                  className={`rounded-xl border p-4 transition ${
                    selected
                      ? 'border-teal-600 bg-teal-50/40 ring-1 ring-teal-600'
                      : 'border-navy-200 bg-surface-50'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-3">
                      <DoctorAvatar doctorId={doc.id} hasAvatar={doc.has_avatar} name={doc.full_name} />
                      <div>
                        <div className="flex flex-wrap items-center gap-1.5">
                        <p className="text-sm font-bold text-navy-900">{doc.full_name || 'Verified Clinician'}</p>
                        {(doc.bio?.includes('[TEST PROFILE') || doc.bio?.includes('[DEMO / TEST DOCTOR') || doc.qualification?.includes('[TEST DATA]')) ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-900">
                            DEMO / TEST DOCTOR
                          </span>
                        ) : doc.verification_status === 'approved' || doc.verification_status === 'verified' ? (
                          <span className="inline-flex items-center gap-1 rounded-full bg-blue-100 px-2 py-0.5 text-[10px] font-semibold text-blue-800">
                            <BadgeCheck className="h-3 w-3" /> Verified
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-700">
                            Verification Pending
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            doc.is_online
                              ? doc.availability_status === 'busy' || doc.availability_status === 'in_call'
                                ? 'bg-rose-100 text-rose-800'
                                : doc.availability_status === 'away'
                                  ? 'bg-amber-100 text-amber-800'
                                  : 'bg-emerald-100 text-emerald-800'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          <span
                            className={`h-1.5 w-1.5 rounded-full ${
                              doc.is_online
                                ? doc.availability_status === 'busy' || doc.availability_status === 'in_call'
                                  ? 'bg-rose-500'
                                  : doc.availability_status === 'away'
                                    ? 'bg-amber-500'
                                    : 'bg-emerald-500'
                                : 'bg-slate-400'
                            }`}
                          />
                          {doc.is_online
                            ? (doc.availability_status || 'online').replace('_', ' ').toUpperCase()
                            : 'OFFLINE'}
                        </span>
                      </div>
                      <p className="mt-0.5 flex items-center gap-1 text-xs font-medium text-teal-700">
                        <Stethoscope className="h-3.5 w-3.5" /> {doc.specialization}
                        {doc.qualification ? ` · ${doc.qualification}` : ''}
                      </p>
                      </div>
                    </div>
                    <span className="rounded-full bg-white px-2 py-0.5 text-[11px] font-medium text-navy-600">
                      {doc.years_experience}+ yrs
                    </span>
                  </div>
                  {doc.bio && <p className="mt-2 line-clamp-2 text-xs text-navy-600">{doc.bio}</p>}
                  <p className="mt-2 text-[11px] text-navy-500">
                    Languages: {doc.languages_spoken.join(', ').toUpperCase()} &bull; Modes:{' '}
                    {modes.map((m) => MODE_LABELS[m] || m).join(', ')}
                    {doc.consultation_fee_inr != null ? ` · ₹${doc.consultation_fee_inr}` : ''}
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={
                        callNowMutation.isPending ||
                        !doc.is_online ||
                        (doc.availability_status !== 'online' && doc.availability_status !== 'available')
                      }
                      title={
                        doc.is_online && (doc.availability_status === 'online' || doc.availability_status === 'available')
                          ? 'Start instant live video consultation now'
                          : 'CALL NOW is enabled only when this doctor is genuinely ONLINE and available'
                      }
                      onClick={() =>
                        callNowMutation.mutate({
                          doctorId: doc.id,
                          mode: modes.includes('isl_assisted_video') ? 'isl_assisted_video' : modes[0] || 'video',
                        })
                      }
                      className="inline-flex items-center gap-1 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:cursor-not-allowed disabled:bg-slate-200 disabled:text-slate-500 cursor-pointer"
                    >
                      <Video className="h-3.5 w-3.5" /> CALL NOW
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelectedDoctor(doc)
                        setChosenSlot(null)
                        setFeedback(null)
                        if (modes.length > 0 && !modes.includes(consultationMode)) {
                          setConsultationMode(modes[0])
                        }
                      }}
                      className="rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800 cursor-pointer"
                    >
                      {selected ? 'Selected for Booking' : 'Book Appointment'}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setProfileDetailDocId(profileDetailDocId === doc.id ? null : doc.id)
                      }
                      className="rounded-lg border border-navy-200 bg-white px-3 py-1.5 text-xs font-semibold text-navy-700 hover:bg-navy-50 cursor-pointer"
                    >
                      {profileDetailDocId === doc.id ? 'Hide Profile' : 'View Profile'}
                    </button>
                    <button
                      type="button"
                      disabled={followMutation.isPending}
                      onClick={() =>
                        followMutation.mutate({
                          doctorId: doc.id,
                          follow: !doc.is_following,
                        })
                      }
                      className={`rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                        doc.is_following
                          ? 'border-teal-600 bg-teal-600 text-white hover:bg-teal-700'
                          : 'border-navy-200 bg-white text-navy-800 hover:bg-navy-50'
                      }`}
                    >
                      {doc.is_following ? 'Following ✓' : 'Follow Doctor'}
                    </button>
                    {doc.is_following && (
                      <button
                        type="button"
                        disabled={directCallMutation.isPending}
                        onClick={() =>
                          directCallMutation.mutate({
                            doctorId: doc.id,
                            mode: modes.includes('isl_assisted_video') ? 'isl_assisted_video' : modes[0] || 'video',
                          })
                        }
                        className="inline-flex items-center gap-1 rounded-lg bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                      >
                        <Video className="h-3.5 w-3.5" /> Request Direct Call
                      </button>
                    )}
                    {onPushQueryToDoctor && (
                      <button
                        type="button"
                        onClick={() => onPushQueryToDoctor(doc.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-teal-600 bg-white px-3 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 cursor-pointer"
                      >
                        <MessageSquarePlus className="h-3.5 w-3.5" /> Push Query
                      </button>
                    )}
                  </div>
                  {profileDetailDocId === doc.id && inspectedDoctor && (
                    <div className="mt-3 rounded-lg border border-navy-100 bg-white p-3 text-xs text-navy-700 space-y-1">
                      <p>
                        <strong>Clinician:</strong> {inspectedDoctor.full_name} ({inspectedDoctor.qualification || 'Certified'})
                      </p>
                      <p>
                        <strong>Account Status:</strong> {inspectedDoctor.account_status || 'active'} &bull;{' '}
                        <strong>Presence:</strong>{' '}
                        {inspectedDoctor.is_online ? inspectedDoctor.availability_status : 'Offline'}
                      </p>
                      {inspectedDoctor.bio && <p>{inspectedDoctor.bio}</p>}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}

        {selectedDoctor && (
          <div className="mt-5 rounded-xl border border-navy-200 bg-surface-50 p-4">
            <h3 className="text-sm font-bold text-navy-900">
              Available Slots for {selectedDoctor.full_name || 'Selected Doctor'}
            </h3>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <label htmlFor="slot-target-date" className="text-xs font-medium text-navy-700">
                Date:
              </label>
              <input
                id="slot-target-date"
                type="date"
                min={new Date().toISOString().slice(0, 10)}
                value={selectedDate}
                onChange={(e) => {
                  setSelectedDate(e.target.value)
                  setChosenSlot(null)
                }}
                className="rounded-lg border border-navy-200 bg-white px-3 py-1.5 text-xs text-navy-900"
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              {loadingSlots ? (
                <span className="text-xs text-navy-500">Checking live availability...</span>
              ) : slotsError ? (
                <span className="text-xs text-rose-700">
                  {classifyApiErrorMessage(slotsError, 'Could not load available slots.')}
                </span>
              ) : slots.length === 0 ? (
                <span className="text-xs text-navy-500">
                  No open availability configured for this date.
                </span>
              ) : (
                slots.map((slot) => {
                  const active = chosenSlot?.start_at === slot.start_at
                  const isPast = new Date(slot.start_at).getTime() <= renderNowMs
                  const disabled = !slot.available || isPast
                  return (
                    <button
                      key={slot.start_at}
                      type="button"
                      disabled={disabled}
                      onClick={() => setChosenSlot(slot)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        disabled
                          ? 'cursor-not-allowed border-navy-100 bg-navy-100 text-navy-400 line-through'
                          : active
                            ? 'border-teal-600 bg-teal-600 text-white'
                            : 'border-navy-200 bg-white text-navy-800 hover:border-teal-400 cursor-pointer'
                      }`}
                    >
                      {new Date(slot.start_at).toLocaleTimeString('en-IN', {
                        hour: '2-digit',
                        minute: '2-digit',
                        timeZone: 'Asia/Kolkata',
                      })}{' '}
                      IST
                    </button>
                  )
                })
              )}
            </div>

            {chosenSlot && (
              <div className="mt-4 space-y-3 border-t border-navy-200 pt-3">
                <div className="grid gap-3 sm:grid-cols-3">
                  <div>
                    <label htmlFor="booking-mode" className="mb-1 block text-xs font-semibold text-navy-700">
                      Consultation Mode
                    </label>
                    <select
                      id="booking-mode"
                      value={consultationMode}
                      onChange={(e) => setConsultationMode(e.target.value)}
                      className="w-full rounded-lg border border-navy-200 bg-white px-3 py-2 text-xs text-navy-900"
                    >
                      {doctorModes.map((m) => (
                        <option key={m} value={m}>
                          {MODE_LABELS[m] || m}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="booking-reason" className="mb-1 block text-xs font-semibold text-navy-700">
                      Consultation Reason
                    </label>
                    <input
                      id="booking-reason"
                      type="text"
                      value={reason}
                      onChange={(e) => setReason(e.target.value)}
                      placeholder="Brief symptoms or follow-up..."
                      className="w-full rounded-lg border border-navy-200 bg-white px-3 py-2 text-xs text-navy-900"
                    />
                  </div>
                  <div>
                    <label htmlFor="booking-lang" className="mb-1 block text-xs font-semibold text-navy-700">
                      Communication Language
                    </label>
                    <select
                      id="booking-lang"
                      value={language}
                      onChange={(e) => setLanguage(e.target.value)}
                      className="w-full rounded-lg border border-navy-200 bg-white px-3 py-2 text-xs text-navy-900"
                    >
                      <option value="en">English</option>
                      <option value="hi">Hindi</option>
                      <option value="mr">Marathi</option>
                      <option value="ta">Tamil</option>
                      <option value="te">Telugu</option>
                      <option value="bn">Bengali</option>
                    </select>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {demoInstantEnabled && (
                    <button
                      type="button"
                      disabled={bookAndStartMutation.isPending}
                      onClick={() => bookAndStartMutation.mutate()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-50 cursor-pointer"
                    >
                      <Video className="h-3.5 w-3.5" />
                      {bookAndStartMutation.isPending ? 'Starting...' : 'BOOK AND START CONSULTATION'}
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={bookMutation.isPending}
                    onClick={() => bookMutation.mutate()}
                    className="rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50 cursor-pointer"
                  >
                    {bookMutation.isPending ? 'Booking...' : 'Confirm Appointment'}
                  </button>
                  {demoInstantEnabled && (
                    <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-[10px] font-bold text-amber-900">
                      DEMO INSTANT MODE
                    </span>
                  )}
                </div>
              </div>
            )}

            {feedback && (
              <p
                role={feedback.type === 'err' ? 'alert' : 'status'}
                className={`mt-3 text-xs font-medium ${feedback.type === 'err' ? 'text-rose-700' : 'text-teal-700'}`}
              >
                {feedback.text}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Direct Consultation Requests to Followed Doctors */}
      {safeConsultations.some((c) => c.is_direct_request) && (
        <div className="rounded-xl border border-navy-200 bg-white p-6">
          <h3 className="flex items-center gap-2 text-base font-bold text-navy-900">
            <Video className="h-4 w-4 text-teal-600" /> Direct Video Call Requests
          </h3>
          <p className="mt-0.5 text-xs text-navy-500">
            Live direct call requests sent to doctors you follow. You can join once the doctor accepts.
          </p>
          <div className="mt-3 space-y-2.5">
            {safeConsultations
              .filter((c) => c.is_direct_request)
              .map((req) => (
                <div
                  key={req.id}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-navy-100 bg-surface-50 p-3.5"
                >
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-bold text-navy-900">
                        {req.doctor_name || 'Followed Doctor'}
                      </span>
                      <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-bold uppercase text-teal-800">
                        {req.status.toUpperCase()}
                      </span>
                    </div>
                    {req.request_note && (
                      <p className="mt-1 text-xs text-navy-600">Note: {req.request_note}</p>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {['accepted', 'connecting', 'connected', 'active'].includes(req.status) && (
                      <Link
                        to={`/consultation/${req.id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                      >
                        <Video className="h-3.5 w-3.5" /> Join Video Call
                      </Link>
                    )}
                    {req.status === 'requested' && (
                      <button
                        type="button"
                        onClick={() => cancelDirectMutation.mutate(req.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        <XCircle className="h-3.5 w-3.5" /> Cancel Request
                      </button>
                    )}
                  </div>
                </div>
              ))}
          </div>
        </div>
      )}

      {/* My Appointments with Upcoming / Past / Cancelled filters */}
      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-100 pb-4">
          <h3 className="flex items-center gap-2 text-base font-bold text-navy-900">
            <Calendar className="h-4 w-4 text-teal-600" /> My Appointments &amp; Consultations
          </h3>
          <div className="flex gap-1.5" role="tablist" aria-label="Filter appointments">
            {(['upcoming', 'past', 'cancelled'] as const).map((tabKey) => (
              <button
                key={tabKey}
                type="button"
                role="tab"
                aria-selected={apptFilter === tabKey}
                onClick={() => setApptFilter(tabKey)}
                className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize cursor-pointer ${
                  apptFilter === tabKey
                    ? 'bg-navy-900 text-white'
                    : 'border border-navy-200 bg-surface-50 text-navy-700'
                }`}
              >
                {tabKey}
              </button>
            ))}
          </div>
        </div>

        {loadingAppts ? (
          <p className="mt-4 text-xs text-navy-500">Loading your appointments...</p>
        ) : apptsError ? (
          <div role="alert" className="mt-4 flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <span>{classifyApiErrorMessage(apptsError, 'Failed to fetch appointments.')}</span>
            <button
              type="button"
              onClick={() => void refetchAppts()}
              className="rounded border border-rose-300 bg-white px-2.5 py-1 font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : filteredAppointments.length === 0 ? (
          <p className="mt-4 text-xs text-navy-500">
            No {apptFilter} appointments found.
          </p>
        ) : (
          <div className="mt-4 space-y-3">
            {filteredAppointments.map((appt) => (
              <div
                key={appt.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-navy-100 bg-surface-50 p-4"
              >
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm font-bold text-navy-900">
                      {appt.doctor_name || 'Clinician'}
                    </span>
                    <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold uppercase text-navy-700">
                      {appt.status}
                    </span>
                    {appt.consultation_mode && (
                      <span className="rounded bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-800">
                        {MODE_LABELS[appt.consultation_mode] || appt.consultation_mode}
                      </span>
                    )}
                  </div>
                  <p className="mt-1 flex items-center gap-1.5 text-xs text-navy-600">
                    <Clock className="h-3.5 w-3.5" />
                    {new Date(appt.scheduled_start).toLocaleString()} &bull; {appt.doctor_specialization || 'General'}
                  </p>
                  {appt.reason && <p className="mt-1 text-xs text-navy-500">Reason: {appt.reason}</p>}
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {appt.consultation_id && ['confirmed', 'in_progress', 'scheduled'].includes(appt.status) && (
                    <>
                      <button
                        type="button"
                        disabled={startingCallId === appt.consultation_id}
                        onClick={async () => {
                          const cid = appt.consultation_id!
                          setStartingCallId(cid)
                          setFeedback(null)
                          try {
                            await apiRequest(`/api/consultations/${cid}/call-invite`, { method: 'POST' })
                            navigate(`/consultation/${cid}`)
                          } catch (err) {
                            setFeedback({
                              type: 'err',
                              text: classifyApiErrorMessage(err, 'Unable to ring doctor right now.'),
                            })
                          } finally {
                            setStartingCallId(null)
                          }
                        }}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50 cursor-pointer"
                      >
                        <Video className="h-3.5 w-3.5" />{' '}
                        {startingCallId === appt.consultation_id ? 'Calling Doctor...' : 'Start Video Consultation'}
                      </button>
                      <Link
                        to={`/consultation/${appt.consultation_id}`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                      >
                        <Video className="h-3.5 w-3.5" /> Join Video Call
                      </Link>
                    </>
                  )}
                  {['pending', 'confirmed'].includes(appt.status) && (
                    <button
                      type="button"
                      onClick={() => cancelMutation.mutate(appt.id)}
                      className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 hover:bg-rose-50 cursor-pointer"
                    >
                      <XCircle className="h-3.5 w-3.5" /> Cancel
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
