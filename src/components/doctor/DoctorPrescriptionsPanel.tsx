import { useState } from 'react'
import { CheckCircle2, Edit3, FileText, History, Loader2, Pill, Printer, XCircle } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetchBlob, apiRequest, classifyApiErrorMessage } from '../../services/apiClient'
import type { DoctorAssignedPatient, PrescriptionItem } from '../../types/telehealth'

interface DoctorPrescriptionsPanelProps {
  preselectedPatientId?: string | null
  preselectedConsultationId?: string | null
}

export function DoctorPrescriptionsPanel({
  preselectedPatientId = null,
  preselectedConsultationId = null,
}: DoctorPrescriptionsPanelProps) {
  const queryClient = useQueryClient()
  const [patientOverride, setPatientOverride] = useState<string | null>(null)
  const [medicineName, setMedicineName] = useState('')
  const [dosage, setDosage] = useState('')
  const [frequency, setFrequency] = useState('')
  const [duration, setDuration] = useState('')
  const [instructions, setInstructions] = useState('')
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [editingRxId, setEditingRxId] = useState<string | null>(null)
  const [editDraft, setEditDraft] = useState({ medicine_name: '', dosage: '', frequency: '', duration: '', instructions: '' })
  const [versionsModal, setVersionsModal] = useState<{ id: string; rows: Array<{ version_number: number; version_type: string; actor_role: string; created_at: string }> } | null>(null)

  const aiDraftMutation = useMutation({
    mutationFn: () =>
      apiRequest<PrescriptionItem>('/api/prescriptions/ai-draft', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: selectedPatientId,
          consultation_id: consultationId,
        }),
      }),
    onSuccess: async () => {
      setFeedback({ type: 'ok', text: 'AI draft created (UNPUBLISHED). Edit and click Approve & Publish when ready.' })
      await queryClient.invalidateQueries({ queryKey: ['doctor-prescriptions'] })
    },
    onError: (err) => setFeedback({ type: 'err', text: classifyApiErrorMessage(err, 'Could not create AI draft.') }),
  })

  const updateRxMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/prescriptions/${id}`, {
        method: 'PUT',
        body: JSON.stringify(editDraft),
      }),
    onSuccess: async () => {
      setEditingRxId(null)
      setFeedback({ type: 'ok', text: 'Prescription draft updated and version recorded.' })
      await queryClient.invalidateQueries({ queryKey: ['doctor-prescriptions'] })
    },
    onError: (err) => setFeedback({ type: 'err', text: classifyApiErrorMessage(err, 'Could not update draft.') }),
  })

  const publishRxMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/prescriptions/${id}/publish`, { method: 'POST' }),
    onSuccess: async () => {
      setFeedback({ type: 'ok', text: 'Prescription approved, published to Patient Portal, and patient notified.' })
      await queryClient.invalidateQueries({ queryKey: ['doctor-prescriptions'] })
    },
    onError: (err) => setFeedback({ type: 'err', text: classifyApiErrorMessage(err, 'Edit placeholders before publishing.') }),
  })

  const rejectRxMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/prescriptions/${id}/reject`, { method: 'POST' }),
    onSuccess: async () => {
      setFeedback({ type: 'ok', text: 'AI draft rejected and archived in version history.' })
      await queryClient.invalidateQueries({ queryKey: ['doctor-prescriptions'] })
    },
  })

  async function viewVersions(rxId: string) {
    const rows = await apiRequest<Array<{ version_number: number; version_type: string; actor_role: string; created_at: string }>>(`/api/prescriptions/${rxId}/versions`)
    setVersionsModal({ id: rxId, rows })
  }

  async function openPrintable(rxId: string) {
    const blob = await apiFetchBlob(`/api/prescriptions/${rxId}/download`)
    window.open(URL.createObjectURL(blob), '_blank', 'noopener,noreferrer')
  }

  const { data: patients = [] } = useQuery<DoctorAssignedPatient[]>({
    queryKey: ['doctor-assigned-patients'],
    queryFn: () => apiRequest<DoctorAssignedPatient[]>('/api/doctors/me/patients'),
  })

  const {
    data: prescriptions = [],
    isLoading,
    error,
  } = useQuery<PrescriptionItem[]>({
    queryKey: ['doctor-prescriptions'],
    queryFn: () => apiRequest<PrescriptionItem[]>('/api/prescriptions'),
  })

  const selectedPatientId = patientOverride ?? preselectedPatientId ?? (patients[0]?.patient_id || '')
  const matchedPatient = patients.find((p) => p.patient_id === selectedPatientId)
  const consultationId =
    (patientOverride === null && preselectedConsultationId) ||
    matchedPatient?.latest_consultation_id ||
    null

  const issueMutation = useMutation({
    mutationFn: async () => {
      if (!selectedPatientId) throw new Error('Select an authorized patient first.')
      if (!medicineName.trim() || !dosage.trim() || !frequency.trim() || !duration.trim()) {
        throw new Error('Medicine name, dosage, frequency, and duration are required.')
      }
      return apiRequest<PrescriptionItem>('/api/prescriptions', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: selectedPatientId,
          consultation_id: consultationId,
          medicine_name: medicineName.trim(),
          dosage: dosage.trim(),
          frequency: frequency.trim(),
          duration: duration.trim(),
          instructions: instructions.trim() || null,
        }),
      })
    },
    onSuccess: async () => {
      setMedicineName('')
      setDosage('')
      setFrequency('')
      setDuration('')
      setInstructions('')
      setFeedback({ type: 'ok', text: 'Prescription verified and issued to patient portal.' })
      await queryClient.invalidateQueries({ queryKey: ['doctor-prescriptions'] })
      await queryClient.invalidateQueries({ queryKey: ['doctor-dashboard-summary'] })
    },
    onError: (err) => {
      setFeedback({ type: 'err', text: classifyApiErrorMessage(err, 'Unable to issue prescription.') })
    },
  })

  return (
    <div className="space-y-6">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          issueMutation.mutate()
        }}
        className="rounded-xl border border-navy-200 bg-white p-6"
      >
        <h2 className="flex items-center gap-2 text-lg font-bold text-navy-900">
          <Pill className="h-5 w-5 text-teal-600" />
          Issue Verified Prescription
        </h2>
        <p className="mt-1 text-xs text-navy-500">
          Only clinicians with an active or completed consultation relationship can issue digital prescriptions to a patient.
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="rx-patient" className="mb-1 block text-xs font-semibold text-navy-700">
              Authorized Patient
            </label>
            <select
              id="rx-patient"
              value={selectedPatientId}
              onChange={(e) => setPatientOverride(e.target.value)}
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            >
              <option value="">Select patient...</option>
              {patients.map((p) => (
                <option key={p.patient_id} value={p.patient_id}>
                  {p.full_name || 'Patient'} ({p.appointments_count} appts)
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="rx-med" className="mb-1 block text-xs font-semibold text-navy-700">
              Medicine Name
            </label>
            <input
              id="rx-med"
              type="text"
              value={medicineName}
              onChange={(e) => setMedicineName(e.target.value)}
              placeholder="e.g., Amoxicillin or Paracetamol"
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <label htmlFor="rx-dosage" className="mb-1 block text-xs font-semibold text-navy-700">
              Dosage
            </label>
            <input
              id="rx-dosage"
              type="text"
              value={dosage}
              onChange={(e) => setDosage(e.target.value)}
              placeholder="e.g., 500mg"
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="rx-freq" className="mb-1 block text-xs font-semibold text-navy-700">
                Frequency
              </label>
              <input
                id="rx-freq"
                type="text"
                value={frequency}
                onChange={(e) => setFrequency(e.target.value)}
                placeholder="Twice daily"
                className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
              />
            </div>
            <div>
              <label htmlFor="rx-dur" className="mb-1 block text-xs font-semibold text-navy-700">
                Duration
              </label>
              <input
                id="rx-dur"
                type="text"
                value={duration}
                onChange={(e) => setDuration(e.target.value)}
                placeholder="5 days"
                className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
              />
            </div>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="rx-inst" className="mb-1 block text-xs font-semibold text-navy-700">
              Clinical Instructions / Precautions
            </label>
            <textarea
              id="rx-inst"
              rows={2}
              value={instructions}
              onChange={(e) => setInstructions(e.target.value)}
              placeholder="Take after meals; return if rash persists..."
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
        </div>

        {feedback && (
          <p
            role={feedback.type === 'err' ? 'alert' : 'status'}
            className={`mt-3 flex items-center gap-1.5 text-xs font-semibold ${
              feedback.type === 'err' ? 'text-rose-700' : 'text-teal-700'
            }`}
          >
            {feedback.type === 'ok' && <CheckCircle2 className="h-4 w-4" />}
            {feedback.text}
          </p>
        )}

        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button
            type="button"
            disabled={!selectedPatientId || aiDraftMutation.isPending}
            onClick={() => aiDraftMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-teal-600 bg-white px-4 py-2 text-xs font-semibold text-teal-800 hover:bg-teal-50 disabled:opacity-50 cursor-pointer"
          >
            Create AI Draft (Review Only)
          </button>
          <button
            type="submit"
            disabled={issueMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50 cursor-pointer"
          >
            {issueMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            Save &amp; Issue Prescription
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <h3 className="flex items-center gap-2 text-base font-bold text-navy-900">
          <FileText className="h-4 w-4 text-teal-600" />
          Issued Prescriptions History ({prescriptions.length})
        </h3>
        {isLoading ? (
          <p className="py-6 text-xs text-navy-500">Loading prescriptions...</p>
        ) : error ? (
          <p className="py-4 text-xs text-rose-700">{classifyApiErrorMessage(error)}</p>
        ) : prescriptions.length === 0 ? (
          <p className="py-4 text-xs text-navy-500">No prescriptions issued yet.</p>
        ) : (
          <div className="mt-4 grid gap-3 sm:grid-cols-2">
            {prescriptions.map((rx) => (
              <div key={rx.id} className="rounded-xl border border-navy-100 bg-surface-50 p-4 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <span className="text-sm font-bold text-navy-900">{rx.medicine_name}</span>
                  <span
                    className={`rounded-full px-2 py-0.5 text-[10px] font-semibold uppercase ${
                      rx.status === 'draft'
                        ? 'bg-amber-100 text-amber-900'
                        : rx.status === 'rejected'
                          ? 'bg-rose-100 text-rose-800'
                          : 'bg-teal-50 text-teal-800'
                    }`}
                  >
                    {rx.status}
                  </span>
                </div>
                {editingRxId === rx.id ? (
                  <div className="mt-2 space-y-2">
                    <input value={editDraft.medicine_name} onChange={(e) => setEditDraft((p) => ({ ...p, medicine_name: e.target.value }))} placeholder="Medicine" className="w-full rounded border border-navy-200 bg-white px-2 py-1" />
                    <div className="grid grid-cols-3 gap-1.5">
                      <input value={editDraft.dosage} onChange={(e) => setEditDraft((p) => ({ ...p, dosage: e.target.value }))} placeholder="Dosage" className="rounded border border-navy-200 bg-white px-2 py-1" />
                      <input value={editDraft.frequency} onChange={(e) => setEditDraft((p) => ({ ...p, frequency: e.target.value }))} placeholder="Frequency" className="rounded border border-navy-200 bg-white px-2 py-1" />
                      <input value={editDraft.duration} onChange={(e) => setEditDraft((p) => ({ ...p, duration: e.target.value }))} placeholder="Duration" className="rounded border border-navy-200 bg-white px-2 py-1" />
                    </div>
                    <textarea rows={2} value={editDraft.instructions} onChange={(e) => setEditDraft((p) => ({ ...p, instructions: e.target.value }))} placeholder="Instructions" className="w-full rounded border border-navy-200 bg-white px-2 py-1" />
                    <div className="flex gap-2">
                      <button type="button" onClick={() => updateRxMutation.mutate(rx.id)} className="rounded bg-teal-600 px-2.5 py-1 font-semibold text-white cursor-pointer">Save Version</button>
                      <button type="button" onClick={() => setEditingRxId(null)} className="rounded border border-navy-200 bg-white px-2.5 py-1 cursor-pointer">Cancel</button>
                    </div>
                  </div>
                ) : (
                  <>
                    <p className="mt-1 text-navy-700">
                      Patient: <strong>{rx.patient_name || 'Patient'}</strong> &bull; {rx.dosage} &bull; {rx.frequency} &bull; {rx.duration}
                    </p>
                    {rx.instructions && <p className="mt-1 text-navy-600">{rx.instructions}</p>}
                  </>
                )}
                <p className="mt-2 text-[11px] text-navy-400">
                  {new Date(rx.issued_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                </p>
                <div className="mt-2.5 flex flex-wrap gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setEditingRxId(rx.id)
                      setEditDraft({
                        medicine_name: rx.medicine_name,
                        dosage: rx.dosage,
                        frequency: rx.frequency,
                        duration: rx.duration,
                        instructions: rx.instructions || '',
                      })
                    }}
                    className="inline-flex items-center gap-1 rounded border border-navy-200 bg-white px-2 py-1 text-[11px] font-medium hover:bg-navy-50 cursor-pointer"
                  >
                    <Edit3 className="h-3 w-3" /> Edit
                  </button>
                  {rx.status === 'draft' && (
                    <>
                      <button
                        type="button"
                        onClick={() => publishRxMutation.mutate(rx.id)}
                        className="inline-flex items-center gap-1 rounded bg-emerald-600 px-2 py-1 text-[11px] font-semibold text-white hover:bg-emerald-700 cursor-pointer"
                      >
                        <CheckCircle2 className="h-3 w-3" /> Approve &amp; Publish
                      </button>
                      <button
                        type="button"
                        onClick={() => rejectRxMutation.mutate(rx.id)}
                        className="inline-flex items-center gap-1 rounded border border-rose-200 bg-white px-2 py-1 text-[11px] font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        <XCircle className="h-3 w-3" /> Reject Draft
                      </button>
                    </>
                  )}
                  <button
                    type="button"
                    onClick={() => void viewVersions(rx.id)}
                    className="inline-flex items-center gap-1 rounded border border-navy-200 bg-white px-2 py-1 text-[11px] font-medium hover:bg-navy-50 cursor-pointer"
                  >
                    <History className="h-3 w-3" /> History
                  </button>
                  <button
                    type="button"
                    onClick={() => void openPrintable(rx.id)}
                    className="inline-flex items-center gap-1 rounded border border-navy-200 bg-white px-2 py-1 text-[11px] font-medium hover:bg-navy-50 cursor-pointer"
                  >
                    <Printer className="h-3 w-3" /> Print / PDF
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        {versionsModal && (
          <div className="mt-4 rounded-xl border border-navy-200 bg-white p-4 text-xs">
            <div className="flex items-center justify-between">
              <strong>Audit Version History ({versionsModal.id.slice(0, 8)})</strong>
              <button type="button" onClick={() => setVersionsModal(null)} className="text-navy-500 underline cursor-pointer">Close</button>
            </div>
            <ul className="mt-2 space-y-1">
              {versionsModal.rows.map((v) => (
                <li key={v.version_number} className="text-navy-700">
                  v{v.version_number} &bull; <strong>{v.version_type}</strong> ({v.actor_role}) &bull; {new Date(v.created_at).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata' })} IST
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  )
}
