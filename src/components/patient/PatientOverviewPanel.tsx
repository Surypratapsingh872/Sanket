import { Link } from 'react-router-dom'
import { Bot, Calendar, FileText, Mic, QrCode, Stethoscope, Video } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { apiRequest } from '../../services/apiClient'
import type {
  AppointmentItem,
  DoctorPublicSummary,
  PatientQueryItem,
  PrescriptionItem,
} from '../../types/telehealth'

interface PatientOverviewPanelProps {
  onNavigateTab: (
    tab:
      | 'appointments'
      | 'prescriptions'
      | 'records'
      | 'queries'
      | 'qr'
      | 'assistant'
      | 'profile'
      | 'practice',
  ) => void
}

export function PatientOverviewPanel({ onNavigateTab }: PatientOverviewPanelProps) {
  const { data: doctors = [] } = useQuery<DoctorPublicSummary[]>({
    queryKey: ['verified-doctors'],
    queryFn: () => apiRequest<DoctorPublicSummary[]>('/api/doctors/verified'),
    staleTime: 15_000,
  })

  const { data: appointments = [], isLoading: loadingAppts } = useQuery<AppointmentItem[]>({
    queryKey: ['my-appointments'],
    queryFn: () => apiRequest<AppointmentItem[]>('/api/appointments'),
  })

  const { data: queries = [] } = useQuery<PatientQueryItem[]>({
    queryKey: ['my-patient-queries'],
    queryFn: () => apiRequest<PatientQueryItem[]>('/api/queries'),
  })

  const { data: prescriptions = [] } = useQuery<PrescriptionItem[]>({
    queryKey: ['my-prescriptions'],
    queryFn: () => apiRequest<PrescriptionItem[]>('/api/prescriptions'),
  })

  const onlineDoctors = doctors.filter(
    (d) => d.is_online && (d.availability_status === 'online' || d.availability_status === 'available'),
  )
  const upcoming = appointments.filter((a) =>
    ['pending', 'confirmed', 'in_progress', 'scheduled'].includes(a.status),
  )
  const completed = appointments.filter((a) => a.status === 'completed')
  const pendingQueries = queries.filter((q) => q.status !== 'closed')

  return (
    <div className="space-y-5">
      {/* Quick Actions Bar (flat white + blue healthcare SaaS) */}
      <section className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-blue-100 bg-blue-50/50 px-5 py-4">
        <div>
          <h2 className="text-sm font-bold text-slate-900">Quick Actions</h2>
          <p className="text-xs text-slate-600">
            {onlineDoctors.length > 0
              ? `${onlineDoctors.length} doctor${onlineDoctors.length === 1 ? '' : 's'} online now for instant video consultation.`
              : 'No doctors are currently online. Book an upcoming slot or send a query.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onNavigateTab('appointments')}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-blue-700 cursor-pointer"
          >
            <Video className="h-3.5 w-3.5" /> Find Doctors &amp; Call
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('queries')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Mic className="h-3.5 w-3.5 text-blue-600" /> Record Query
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('qr')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <QrCode className="h-3.5 w-3.5 text-blue-600" /> Health QR
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('assistant')}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
          >
            <Bot className="h-3.5 w-3.5 text-blue-600" /> AI Assistant
          </button>
        </div>
      </section>

      {/* Real Backend KPIs */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Online Doctors</p>
          <p className="mt-1 text-2xl font-bold text-emerald-700">{onlineDoctors.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Upcoming Appointments</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{upcoming.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Active Queries</p>
          <p className="mt-1 text-2xl font-bold text-blue-700">{pendingQueries.length}</p>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">Prescriptions</p>
          <p className="mt-1 text-2xl font-bold text-slate-900">{prescriptions.length}</p>
        </div>
      </div>

      <div className="grid gap-5 lg:grid-cols-2">
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <Stethoscope className="h-4 w-4 text-blue-600" /> Upcoming Consultations
            </h3>
            <button
              type="button"
              onClick={() => onNavigateTab('appointments')}
              className="inline-flex items-center gap-1 text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
            >
              <Calendar className="h-3.5 w-3.5" /> Manage all
            </button>
          </div>
          {loadingAppts ? (
            <p className="py-4 text-xs text-slate-500">Loading schedule...</p>
          ) : upcoming.length === 0 ? (
            <p className="py-4 text-xs text-slate-500">
              No upcoming consultations scheduled.
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {upcoming.slice(0, 4).map((a) => (
                <div
                  key={a.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-100 bg-surface-canvas p-3"
                >
                  <div>
                    <p className="text-xs font-bold text-slate-900">{a.doctor_name || 'Clinician'}</p>
                    <p className="text-[11px] text-slate-500">
                      {new Date(a.scheduled_start).toLocaleString()} &bull; {a.status}
                    </p>
                  </div>
                  {a.consultation_id && (
                    <Link
                      to={`/consultation/${a.consultation_id}`}
                      className="inline-flex items-center gap-1 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-blue-700"
                    >
                      <Video className="h-3.5 w-3.5" /> Join Call
                    </Link>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>

        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex items-center justify-between border-b border-slate-100 pb-3">
            <h3 className="flex items-center gap-2 text-sm font-bold text-slate-900">
              <FileText className="h-4 w-4 text-blue-600" /> Recent Prescriptions
            </h3>
            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => onNavigateTab('prescriptions')}
                className="text-xs font-semibold text-blue-600 hover:underline cursor-pointer"
              >
                All Rx
              </button>
              <button
                type="button"
                onClick={() => onNavigateTab('records')}
                className="text-xs font-semibold text-slate-600 hover:underline cursor-pointer"
              >
                Records
              </button>
            </div>
          </div>
          {prescriptions.length === 0 && completed.length === 0 ? (
            <p className="py-4 text-xs text-slate-500">
              No completed consultations or prescriptions yet.
            </p>
          ) : (
            <div className="mt-3 space-y-2.5">
              {prescriptions.slice(0, 3).map((rx) => (
                <div key={rx.id} className="rounded-lg border border-slate-100 bg-surface-canvas p-3 text-xs">
                  <p className="font-bold text-slate-900">{rx.medicine_name}</p>
                  <p className="text-slate-600">
                    {rx.dosage} &bull; {rx.frequency} &bull; {rx.duration}
                  </p>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>
    </div>
  )
}
