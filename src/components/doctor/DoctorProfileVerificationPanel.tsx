import { useEffect, useState } from 'react'
import {
  AlertTriangle,
  BadgeCheck,
  CheckCircle2,
  Download,
  FileText,
  ShieldAlert,
  Upload,
  User,
} from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { apiFetchBlob, apiRequest, classifyApiErrorMessage } from '../../services/apiClient'
import type { DoctorVerificationDoc, FullProfileResponse } from '../../types/telehealth'

const CONSULTATION_MODE_OPTIONS = [
  { id: 'video', label: 'Standard Video' },
  { id: 'isl_assisted_video', label: 'ISL Assisted Video' },
  { id: 'audio', label: 'Audio Call' },
] as const

export function DoctorProfileVerificationPanel() {
  const { user, refreshProfile } = useAuth()
  const queryClient = useQueryClient()

  const {
    data: fullProfile,
    isLoading,
    error: loadError,
    refetch,
  } = useQuery<FullProfileResponse>({
    queryKey: ['my-full-profile'],
    queryFn: () => apiRequest<FullProfileResponse>('/api/profiles/me'),
  })

  if (loadError) {
    return (
      <div role="alert" className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-xs text-rose-800">
        {classifyApiErrorMessage(loadError, 'Unable to load doctor profile.')}{' '}
        <button type="button" onClick={() => void refetch()} className="underline font-semibold">
          Retry
        </button>
      </div>
    )
  }

  if (isLoading || !fullProfile || !user) {
    return (
      <div className="rounded-xl border border-navy-200 bg-white p-6 text-xs text-navy-500">
        Loading clinician profile and verification status...
      </div>
    )
  }

  return (
    <DoctorProfileEditor
      key={fullProfile.updated_at}
      doctorId={user.id}
      fullProfile={fullProfile}
      onUpdated={async () => {
        await queryClient.invalidateQueries({ queryKey: ['my-full-profile'] })
        await queryClient.invalidateQueries({ queryKey: ['doctor-dashboard-summary'] })
        await refreshProfile()
      }}
    />
  )
}

function DoctorProfileEditor({
  doctorId,
  fullProfile,
  onUpdated,
}: {
  doctorId: string
  fullProfile: FullProfileResponse
  onUpdated: () => Promise<void>
}) {
  const queryClient = useQueryClient()
  const dp = fullProfile.doctor_profile
  const [savedBanner, setSavedBanner] = useState<string | null>(null)
  const [formError, setFormError] = useState<string | null>(null)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [docType, setDocType] = useState<'medical_license' | 'degree_certificate' | 'government_id' | 'other'>('medical_license')
  const [docTitle, setDocTitle] = useState('')
  const [docFile, setDocFile] = useState<File | null>(null)

  useEffect(() => {
    if (!dp?.has_avatar) return
    let active = true
    let objUrl: string | null = null
    void apiFetchBlob(`/api/doctors/${doctorId}/avatar`)
      .then((blob) => {
        if (!active) return
        objUrl = URL.createObjectURL(blob)
        setAvatarUrl(objUrl)
      })
      .catch(() => {})
    return () => {
      active = false
      if (objUrl) URL.revokeObjectURL(objUrl)
    }
  }, [doctorId, dp?.has_avatar])

  const { data: verifDocs = [] } = useQuery<DoctorVerificationDoc[]>({
    queryKey: ['doctor-verification-docs'],
    queryFn: () => apiRequest<DoctorVerificationDoc[]>('/api/doctors/me/verification-documents'),
  })

  const [form, setForm] = useState(() => ({
    full_name: fullProfile.full_name || '',
    preferred_language: fullProfile.preferred_language || 'en',
    phone: dp?.phone || '',
    specialization: dp?.specialization || 'General Medicine',
    qualification: dp?.qualification || '',
    registration_number: dp?.registration_number || '',
    years_experience: dp?.years_experience ?? 0,
    consultation_fee_inr: dp?.consultation_fee_inr != null ? String(dp.consultation_fee_inr) : '',
    bio: dp?.bio || '',
    languages_spoken: (dp?.languages_spoken || ['en', 'hi']).join(', '),
    consultation_modes: dp?.consultation_modes || ['video', 'isl_assisted_video', 'audio'],
    accepting_appointments: dp?.accepting_appointments ?? true,
  }))

  const saveProfileMutation = useMutation({
    mutationFn: async () => {
      const feeNum = form.consultation_fee_inr.trim() ? Number(form.consultation_fee_inr) : null
      return apiRequest<FullProfileResponse>('/api/profiles/doctor', {
        method: 'PUT',
        body: JSON.stringify({
          full_name: form.full_name || null,
          preferred_language: form.preferred_language,
          phone: form.phone || null,
          specialization: form.specialization,
          qualification: form.qualification || null,
          registration_number: form.registration_number || null,
          years_experience: Number(form.years_experience) || 0,
          consultation_fee_inr: feeNum !== null && !Number.isNaN(feeNum) ? feeNum : null,
          bio: form.bio || null,
          languages_spoken: form.languages_spoken
            .split(',')
            .map((s) => s.trim().toLowerCase())
            .filter(Boolean),
          consultation_modes: form.consultation_modes,
          accepting_appointments: form.accepting_appointments,
        }),
      })
    },
    onSuccess: async (res) => {
      setFormError(null)
      const statusNow = res.doctor_profile?.verification_status
      setSavedBanner(
        statusNow === 'under_review'
          ? 'Profile updated. Credential edits triggered administrator re-review.'
          : 'Doctor profile updated cleanly.',
      )
      await onUpdated()
      window.setTimeout(() => setSavedBanner(null), 5000)
    },
    onError: (err) => {
      setFormError(classifyApiErrorMessage(err, 'Failed to save profile.'))
    },
  })

  const avatarMutation = useMutation({
    mutationFn: (file: File) => {
      const fd = new FormData()
      fd.append('file', file)
      return apiRequest('/api/profiles/doctor/avatar', { method: 'POST', body: fd })
    },
    onSuccess: async () => {
      await onUpdated()
    },
    onError: (err) => setFormError(classifyApiErrorMessage(err, 'Avatar upload failed.')),
  })

  const uploadDocMutation = useMutation({
    mutationFn: async () => {
      if (!docTitle.trim() || !docFile) {
        throw new Error('Provide a document title and choose a PDF/PNG/JPG/WEBP file.')
      }
      const fd = new FormData()
      fd.append('document_type', docType)
      fd.append('title', docTitle.trim())
      fd.append('file', docFile)
      return apiRequest('/api/doctors/me/verification-documents', { method: 'POST', body: fd })
    },
    onSuccess: async () => {
      setDocTitle('')
      setDocFile(null)
      setFormError(null)
      await queryClient.invalidateQueries({ queryKey: ['doctor-verification-docs'] })
      await onUpdated()
    },
    onError: (err) => setFormError(classifyApiErrorMessage(err, 'Verification upload failed.')),
  })

  async function handleDownloadDoc(doc: DoctorVerificationDoc) {
    const blob = await apiFetchBlob(`/api/doctors/me/verification-documents/${doc.id}/download`)
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = doc.original_filename
    document.body.appendChild(a)
    a.click()
    a.remove()
    URL.revokeObjectURL(url)
  }

  const { data: runtimeFlags } = useQuery<{ require_doctor_verification?: boolean }>({
    queryKey: ['dev-auth-status'],
    queryFn: () => apiRequest('/api/auth/dev-auth-status'),
  })
  const requireVerification = runtimeFlags?.require_doctor_verification ?? true

  const verifStatus = dp?.verification_status || 'verification_pending'
  const isApproved = verifStatus === 'approved' || verifStatus === 'verified'
  const acctStatus = dp?.account_status || 'active'

  return (
    <div className="space-y-6">
      {/* Verification & Account Status Card */}
      <div
        className={`rounded-xl border p-5 ${
          isApproved && acctStatus === 'active'
            ? 'border-teal-200 bg-teal-50/50 text-teal-950'
            : verifStatus === 'rejected' || acctStatus === 'suspended'
              ? 'border-rose-200 bg-rose-50 text-rose-950'
              : 'border-amber-200 bg-amber-50 text-amber-950'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            {isApproved ? (
              <BadgeCheck className="h-5 w-5 text-teal-700" />
            ) : verifStatus === 'rejected' || acctStatus === 'suspended' ? (
              <ShieldAlert className="h-5 w-5 text-rose-700" />
            ) : (
              <AlertTriangle className="h-5 w-5 text-amber-700" />
            )}
            <div>
              <p className="text-sm font-bold">
                Verification Status: {verifStatus.replace(/_/g, ' ').toUpperCase()} &bull; Account:{' '}
                {acctStatus.toUpperCase()}
              </p>
              <p className="text-xs opacity-90">
                {isApproved && acctStatus === 'active'
                  ? 'You are administrator-approved and discoverable in the Patient Portal.'
                  : verifStatus === 'rejected'
                    ? `Rejected: ${dp?.rejection_reason || 'Please review uploaded credentials and contact an administrator.'}`
                    : acctStatus === 'suspended'
                      ? 'Account suspended: new consultations are disabled.'
                      : requireVerification
                        ? 'Pending administrator approval. Doctors cannot appear publicly or accept consultations until verified.'
                        : 'Development Mode Active: verification_pending is bypassed locally so you appear in the Patient Directory and can accept consultations immediately. (Admin approval is still required in production.)'}
              </p>
            </div>
          </div>
          {dp?.verified_at && (
            <span className="rounded bg-white/80 px-2.5 py-1 text-[11px] font-medium">
              Approved {new Date(dp.verified_at).toLocaleDateString()}
            </span>
          )}
        </div>
      </div>

      {/* Main Profile Form */}
      <form
        onSubmit={(e) => {
          e.preventDefault()
          saveProfileMutation.mutate()
        }}
        className="rounded-xl border border-navy-200 bg-white p-6"
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-100 pb-3">
          <div>
            <h2 className="text-lg font-bold text-navy-900">Clinician Profile &amp; Public Preferences</h2>
            <p className="text-xs text-navy-500">
              Note: Modifying your qualification or medical registration number after approval triggers admin re-review.
            </p>
          </div>
          {savedBanner && (
            <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-700">
              <CheckCircle2 className="h-3.5 w-3.5" /> {savedBanner}
            </span>
          )}
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-4 rounded-xl border border-navy-100 bg-surface-50 p-4">
          <div className="flex h-14 w-14 items-center justify-center overflow-hidden rounded-full border border-navy-200 bg-white text-navy-400">
            {avatarUrl ? (
              <img src={avatarUrl} alt="Doctor portrait" className="h-full w-full object-cover" />
            ) : (
              <User className="h-6 w-6" />
            )}
          </div>
          <div>
            <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-navy-200 bg-white px-3 py-1.5 text-xs font-semibold text-navy-800 hover:bg-navy-50">
              <Upload className="h-3.5 w-3.5 text-teal-600" />
              {avatarMutation.isPending ? 'Uploading Photo...' : 'Upload Clinician Photo'}
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={(e) => {
                  const picked = e.target.files?.[0]
                  if (picked) avatarMutation.mutate(picked)
                }}
              />
            </label>
            <p className="mt-1 text-[11px] text-navy-500">Visible in Patient Portal once approved.</p>
          </div>
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">Doctor Full Name</label>
            <input
              type="text"
              value={form.full_name}
              onChange={(e) => setForm({ ...form, full_name: e.target.value })}
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">Phone</label>
            <input
              type="tel"
              value={form.phone}
              onChange={(e) => setForm({ ...form, phone: e.target.value })}
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">Specialization</label>
            <input
              type="text"
              value={form.specialization}
              onChange={(e) => setForm({ ...form, specialization: e.target.value })}
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">Qualification</label>
            <input
              type="text"
              value={form.qualification}
              onChange={(e) => setForm({ ...form, qualification: e.target.value })}
              placeholder="MBBS, MD"
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">Registration / License Number</label>
            <input
              type="text"
              value={form.registration_number}
              onChange={(e) => setForm({ ...form, registration_number: e.target.value })}
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-700">Years Experience</label>
              <input
                type="number"
                min={0}
                value={form.years_experience}
                onChange={(e) => setForm({ ...form, years_experience: Number(e.target.value) })}
                className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-700">Fee (INR)</label>
              <input
                type="number"
                min={0}
                value={form.consultation_fee_inr}
                onChange={(e) => setForm({ ...form, consultation_fee_inr: e.target.value })}
                placeholder="500"
                className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
              />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">Languages Spoken (CSV)</label>
            <input
              type="text"
              value={form.languages_spoken}
              onChange={(e) => setForm({ ...form, languages_spoken: e.target.value })}
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <span className="mb-1 block text-xs font-semibold text-navy-700">Consultation Modes</span>
            <div className="flex flex-wrap gap-3 pt-1.5">
              {CONSULTATION_MODE_OPTIONS.map((m) => {
                const checked = form.consultation_modes.includes(m.id)
                return (
                  <label key={m.id} className="flex items-center gap-1.5 text-xs text-navy-800">
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => {
                        setForm((prev) => ({
                          ...prev,
                          consultation_modes: checked
                            ? prev.consultation_modes.filter((x) => x !== m.id)
                            : [...prev.consultation_modes, m.id],
                        }))
                      }}
                    />
                    {m.label}
                  </label>
                )
              })}
            </div>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-navy-700">Clinical Bio</label>
            <textarea
              rows={2}
              value={form.bio}
              onChange={(e) => setForm({ ...form, bio: e.target.value })}
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <label className="flex items-center gap-2 text-xs font-semibold text-navy-800 sm:col-span-2">
            <input
              type="checkbox"
              checked={form.accepting_appointments}
              onChange={(e) => setForm({ ...form, accepting_appointments: e.target.checked })}
            />
            Accepting new patient appointments
          </label>
        </div>

        {formError && (
          <p role="alert" className="mt-3 text-xs font-medium text-rose-700">
            {formError}
          </p>
        )}

        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={saveProfileMutation.isPending}
            className="rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50 cursor-pointer"
          >
            {saveProfileMutation.isPending ? 'Saving...' : 'Update Doctor Profile'}
          </button>
        </div>
      </form>

      {/* Private Verification Documents Upload */}
      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <h3 className="flex items-center gap-2 text-base font-bold text-navy-900">
          <FileText className="h-4 w-4 text-teal-600" />
          Private Verification Credentials (Admin Review Only)
        </h3>
        <p className="mt-1 text-xs text-navy-500">
          Verification documents are stored securely and are never exposed in public patient listings.
        </p>

        <div className="mt-4 grid gap-3 rounded-xl border border-navy-100 bg-surface-50 p-4 sm:grid-cols-3">
          <select
            aria-label="Verification document type"
            value={docType}
            onChange={(e) => setDocType(e.target.value as typeof docType)}
            className="rounded-lg border border-navy-200 bg-white px-3 py-2 text-xs"
          >
            <option value="medical_license">Medical Registration License</option>
            <option value="degree_certificate">Medical Degree Certificate</option>
            <option value="government_id">Government ID</option>
            <option value="other">Other Credential</option>
          </select>
          <input
            type="text"
            value={docTitle}
            onChange={(e) => setDocTitle(e.target.value)}
            placeholder="Document title (e.g., NMC Certificate)"
            className="rounded-lg border border-navy-200 bg-white px-3 py-2 text-xs"
          />
          <div className="flex gap-2">
            <input
              type="file"
              accept=".pdf,image/png,image/jpeg,image/webp,application/pdf"
              onChange={(e) => setDocFile(e.target.files?.[0] || null)}
              className="w-full text-xs"
            />
            <button
              type="button"
              disabled={uploadDocMutation.isPending}
              onClick={() => uploadDocMutation.mutate()}
              className="shrink-0 rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
            >
              Upload
            </button>
          </div>
        </div>

        {verifDocs.length > 0 && (
          <div className="mt-4 space-y-2">
            {verifDocs.map((d) => (
              <div
                key={d.id}
                className="flex items-center justify-between gap-2 rounded-lg border border-navy-100 bg-surface-50 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-semibold text-navy-900">{d.title}</span>
                  <span className="ml-2 text-navy-500">
                    ({d.document_type.replace(/_/g, ' ')}) &bull; {d.original_filename}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDownloadDoc(d)}
                  className="inline-flex items-center gap-1 font-semibold text-teal-700 hover:underline cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5" /> Download
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
