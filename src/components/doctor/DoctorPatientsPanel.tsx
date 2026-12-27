import { useState } from 'react'
import { Link } from 'react-router-dom'
import { Download, FileText, Pill, Search, ShieldCheck, Users, Video } from 'lucide-react'
import { useQuery } from '@tanstack/react-query'
import { apiFetchBlob, apiRequest, classifyApiErrorMessage } from '../../services/apiClient'
import type { DoctorAssignedPatient, MedicalRecordItem } from '../../types/telehealth'

interface DoctorPatientsPanelProps {
  onIssuePrescription?: (patientId: string, consultationId: string | null) => void
}

export function DoctorPatientsPanel({ onIssuePrescription }: DoctorPatientsPanelProps) {
  const [search, setSearch] = useState('')
  const [selectedPatient, setSelectedPatient] = useState<DoctorAssignedPatient | null>(null)

  const {
    data: patients = [],
    isLoading,
    error,
    refetch,
  } = useQuery<DoctorAssignedPatient[]>({
    queryKey: ['doctor-assigned-patients'],
    queryFn: () => apiRequest<DoctorAssignedPatient[]>('/api/doctors/me/patients'),
  })

  const { data: records = [] } = useQuery<MedicalRecordItem[]>({
    queryKey: ['doctor-patient-records', selectedPatient?.patient_id],
    enabled: Boolean(selectedPatient?.patient_id && selectedPatient.consent_granted),
    queryFn: () =>
      apiRequest<MedicalRecordItem[]>(
        `/api/medical-records?patient_id=${selectedPatient!.patient_id}`,
      ),
  })

  async function downloadRecord(rec: MedicalRecordItem) {
    const blob = await apiFetchBlob(`/api/medical-records/${rec.id}/download`)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = rec.original_filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  const filtered = patients.filter((p) => {
    const q = search.trim().toLowerCase()
    if (!q) return true
    return (p.full_name || '').toLowerCase().includes(q)
  })

  return (
    <div className="grid gap-6 lg:grid-cols-12">
      <div className="rounded-xl border border-navy-200 bg-white p-5 lg:col-span-5">
        <div className="flex items-center justify-between gap-2 border-b border-navy-100 pb-3">
          <h2 className="flex items-center gap-2 text-base font-bold text-navy-900">
            <Users className="h-4 w-4 text-teal-600" />
            Authorized Patient Roster ({patients.length})
          </h2>
        </div>

        <div className="relative mt-3">
          <Search className="pointer-events-none absolute top-2.5 left-3 h-4 w-4 text-navy-400" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search assigned patients..."
            className="w-full rounded-lg border border-navy-200 py-2 pr-3 pl-9 text-xs text-navy-900"
          />
        </div>

        {isLoading ? (
          <p className="py-6 text-center text-xs text-navy-500">Loading assigned patients...</p>
        ) : error ? (
          <div role="alert" className="mt-3 rounded-lg bg-rose-50 p-3 text-xs text-rose-800">
            {classifyApiErrorMessage(error, 'Failed to load patients.')}{' '}
            <button type="button" onClick={() => void refetch()} className="underline font-semibold">
              Retry
            </button>
          </div>
        ) : filtered.length === 0 ? (
          <p className="py-6 text-center text-xs text-navy-500">
            No assigned patients found. Patients appear here only after booking with you or sending you a query.
          </p>
        ) : (
          <div className="mt-3 space-y-2">
            {filtered.map((p) => {
              const active = selectedPatient?.patient_id === p.patient_id
              return (
                <button
                  key={p.patient_id}
                  type="button"
                  onClick={() => setSelectedPatient(p)}
                  className={`w-full rounded-xl border p-3.5 text-left transition cursor-pointer ${
                    active
                      ? 'border-teal-600 bg-teal-50/40 ring-1 ring-teal-600'
                      : 'border-navy-100 bg-surface-50 hover:border-navy-300'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-bold text-navy-900">
                      {p.full_name || 'Patient'}
                    </span>
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                        p.consent_granted
                          ? 'bg-teal-100 text-teal-800'
                          : 'bg-amber-100 text-amber-800'
                      }`}
                    >
                      {p.consent_granted ? 'Consent Granted' : 'Limited (No Consent)'}
                    </span>
                  </div>
                  <p className="mt-1 text-[11px] text-navy-500">
                    Lang: {p.preferred_language.toUpperCase()} &bull; Appts: {p.appointments_count} &bull; Queries: {p.queries_count} &bull; Rx: {p.prescriptions_count}
                  </p>
                </button>
              )
            })}
          </div>
        )}
      </div>

      <div className="rounded-xl border border-navy-200 bg-white p-6 lg:col-span-7">
        {!selectedPatient ? (
          <div className="py-12 text-center text-xs text-navy-500">
            Select an authorized patient on the left to review consent status, medical history, allergies, and shared records.
          </div>
        ) : (
          <div className="space-y-5">
            <div className="flex flex-wrap items-start justify-between gap-3 border-b border-navy-100 pb-4">
              <div>
                <h3 className="text-lg font-bold text-navy-900">
                  {selectedPatient.full_name || 'Verified Patient'}
                </h3>
                <p className="text-xs text-navy-500">
                  Preferred Language: {selectedPatient.preferred_language.toUpperCase()}
                  {selectedPatient.gender ? ` · ${selectedPatient.gender}` : ''}
                  {selectedPatient.blood_group ? ` · Blood: ${selectedPatient.blood_group}` : ''}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                {selectedPatient.latest_consultation_id && (
                  <Link
                    to={`/consultation/${selectedPatient.latest_consultation_id}`}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                  >
                    <Video className="h-3.5 w-3.5" /> Video Consultation
                  </Link>
                )}
                {onIssuePrescription && (
                  <button
                    type="button"
                    onClick={() =>
                      onIssuePrescription(
                        selectedPatient.patient_id,
                        selectedPatient.latest_consultation_id,
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800 cursor-pointer"
                  >
                    <Pill className="h-3.5 w-3.5" /> Write Prescription
                  </button>
                )}
              </div>
            </div>

            {!selectedPatient.consent_granted ? (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
                <span>
                  This patient has not enabled medical profile record-sharing consent. Allergies, history, and uploaded files remain protected until the patient enables consent.
                </span>
              </div>
            ) : (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="rounded-lg border border-navy-100 bg-surface-50 p-3 text-xs">
                    <p className="font-bold text-navy-800">Allergies</p>
                    <p className="mt-1 text-navy-600">{selectedPatient.allergies || 'None reported'}</p>
                  </div>
                  <div className="rounded-lg border border-navy-100 bg-surface-50 p-3 text-xs">
                    <p className="font-bold text-navy-800">Existing Conditions</p>
                    <p className="mt-1 text-navy-600">{selectedPatient.existing_conditions || 'None reported'}</p>
                  </div>
                  <div className="rounded-lg border border-navy-100 bg-surface-50 p-3 text-xs">
                    <p className="font-bold text-navy-800">Current Medications</p>
                    <p className="mt-1 text-navy-600">{selectedPatient.current_medications || 'None reported'}</p>
                  </div>
                  <div className="rounded-lg border border-navy-100 bg-surface-50 p-3 text-xs">
                    <p className="font-bold text-navy-800">Medical History</p>
                    <p className="mt-1 text-navy-600">{selectedPatient.medical_history || 'No notes recorded'}</p>
                  </div>
                </div>

                <div>
                  <h4 className="flex items-center gap-1.5 text-sm font-bold text-navy-900">
                    <FileText className="h-4 w-4 text-teal-600" />
                    Consented Medical Records ({records.length})
                  </h4>
                  {records.length === 0 ? (
                    <p className="mt-2 text-xs text-navy-500">No medical documents uploaded by this patient.</p>
                  ) : (
                    <div className="mt-2 space-y-2">
                      {records.map((rec) => (
                        <div
                          key={rec.id}
                          className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-navy-100 bg-surface-50 px-3 py-2 text-xs"
                        >
                          <div>
                            <span className="font-semibold text-navy-900">{rec.title}</span>
                            <span className="ml-2 text-navy-500">({rec.category})</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => void downloadRecord(rec)}
                            className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline cursor-pointer"
                          >
                            <Download className="h-3.5 w-3.5" /> Download
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
