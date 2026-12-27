import { useEffect, useState } from 'react'
import { CheckCircle2, Loader2, ShieldCheck, Upload, User } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { apiFetchBlob, apiRequest, classifyApiErrorMessage } from '../../services/apiClient'
import type { AuditLogItem, FullProfileResponse } from '../../types/telehealth'

const LANGUAGES = [
  { code: 'en', label: 'English' },
  { code: 'hi', label: 'Hindi (हिन्दी)' },
  { code: 'mr', label: 'Marathi (मराठी)' },
  { code: 'ta', label: 'Tamil (தமிழ்)' },
  { code: 'te', label: 'Telugu (తెలుగు)' },
  { code: 'bn', label: 'Bengali (বাংলা)' },
  { code: 'gu', label: 'Gujarati (ગુજરાતી)' },
  { code: 'kn', label: 'Kannada (ಕನ್ನಡ)' },
  { code: 'ml', label: 'Malayalam (മലയാളം)' },
]

function PatientHealthProfileForm({ fullProfile }: { fullProfile: FullProfileResponse }) {
  const { refreshProfile } = useAuth()
  const queryClient = useQueryClient()
  const [savedBanner, setSavedBanner] = useState(false)
  const [avatarUrl, setAvatarUrl] = useState<string | null>(null)
  const [avatarError, setAvatarError] = useState<string | null>(null)
  const pp = fullProfile.patient_profile

  useEffect(() => {
    if (!pp?.has_avatar) return
    let active = true
    let objectUrl: string | null = null
    void apiFetchBlob('/api/profiles/avatar')
      .then((blob) => {
        if (!active) return
        objectUrl = URL.createObjectURL(blob)
        setAvatarUrl(objectUrl)
      })
      .catch(() => {})
    return () => {
      active = false
      if (objectUrl) URL.revokeObjectURL(objectUrl)
    }
  }, [pp?.has_avatar])

  const avatarMutation = useMutation({
    mutationFn: async (selectedFile: File) => {
      const form = new FormData()
      form.append('file', selectedFile)
      return apiRequest<{ uploaded: boolean }>('/api/profiles/avatar', {
        method: 'POST',
        body: form,
      })
    },
    onSuccess: async () => {
      setAvatarError(null)
      await queryClient.invalidateQueries({ queryKey: ['my-full-profile'] })
    },
    onError: (err) => {
      setAvatarError(classifyApiErrorMessage(err, 'Unable to upload profile image.'))
    },
  })

  const [form, setForm] = useState(() => ({
    full_name: fullProfile.full_name || '',
    preferred_language: fullProfile.preferred_language || 'en',
    date_of_birth: pp?.date_of_birth || '',
    gender: pp?.gender || '',
    blood_group: pp?.blood_group || '',
    height_cm: pp?.height_cm != null ? String(pp.height_cm) : '',
    weight_kg: pp?.weight_kg != null ? String(pp.weight_kg) : '',
    phone: pp?.phone || '',
    address: pp?.address || '',
    emergency_contact_name: pp?.emergency_contact_name || '',
    emergency_contact_phone: pp?.emergency_contact_phone || '',
    medical_history: pp?.medical_history || '',
    allergies: pp?.allergies || '',
    existing_conditions: pp?.existing_conditions || '',
    current_medications: pp?.current_medications || '',
    consent_to_share_records: Boolean(pp?.consent_to_share_records),
    isl_preferred: pp?.accessibility_preferences?.isl_preferred ?? true,
    captions: pp?.accessibility_preferences?.captions ?? true,
    high_contrast: pp?.accessibility_preferences?.high_contrast ?? false,
  }))

  const saveMutation = useMutation({
    mutationFn: async () => {
      const heightNum = form.height_cm.trim() ? Number(form.height_cm) : null
      const weightNum = form.weight_kg.trim() ? Number(form.weight_kg) : null
      return apiRequest<FullProfileResponse>('/api/profiles/patient', {
        method: 'PUT',
        body: JSON.stringify({
          full_name: form.full_name || null,
          preferred_language: form.preferred_language,
          date_of_birth: form.date_of_birth || null,
          gender: form.gender || null,
          blood_group: form.blood_group || null,
          height_cm: heightNum !== null && !Number.isNaN(heightNum) ? heightNum : null,
          weight_kg: weightNum !== null && !Number.isNaN(weightNum) ? weightNum : null,
          phone: form.phone || null,
          address: form.address || null,
          emergency_contact_name: form.emergency_contact_name || null,
          emergency_contact_phone: form.emergency_contact_phone || null,
          medical_history: form.medical_history || null,
          allergies: form.allergies || null,
          existing_conditions: form.existing_conditions || null,
          current_medications: form.current_medications || null,
          consent_to_share_records: form.consent_to_share_records,
          accessibility_preferences: {
            isl_preferred: form.isl_preferred,
            captions: form.captions,
            high_contrast: form.high_contrast,
          },
        }),
      })
    },
    onSuccess: async () => {
      setSavedBanner(true)
      await queryClient.invalidateQueries({ queryKey: ['my-full-profile'] })
      await queryClient.invalidateQueries({ queryKey: ['my-audit-logs'] })
      await refreshProfile()
      window.setTimeout(() => setSavedBanner(false), 3000)
    },
  })

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        saveMutation.mutate()
      }}
      className="rounded-xl border border-navy-200 bg-white p-6 shadow-xs"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-100 pb-4">
        <div>
          <h2 className="text-lg font-bold text-navy-900">Patient Health Profile &amp; Accessibility</h2>
          <p className="text-xs text-navy-500">
            Private clinical information is strictly protected and shared only with your explicit consent.
          </p>
        </div>
        {savedBanner && (
          <span className="inline-flex items-center gap-1 rounded-full bg-teal-50 px-3 py-1 text-xs font-semibold text-teal-700">
            <CheckCircle2 className="h-3.5 w-3.5" /> Saved
          </span>
        )}
      </div>

      <div className="mt-4 flex flex-wrap items-center gap-4 rounded-xl border border-navy-100 bg-surface-50 p-4">
        <div className="flex h-16 w-16 items-center justify-center overflow-hidden rounded-full border border-navy-200 bg-white text-navy-400">
          {avatarUrl ? (
            <img src={avatarUrl} alt="Patient avatar" className="h-full w-full object-cover" />
          ) : (
            <User className="h-7 w-7" />
          )}
        </div>
        <div className="space-y-1">
          <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-navy-200 bg-white px-3 py-1.5 text-xs font-semibold text-navy-800 hover:bg-navy-50">
            <Upload className="h-3.5 w-3.5 text-teal-600" />
            {avatarMutation.isPending ? 'Uploading Photo...' : 'Upload Profile Photo'}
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
          <p className="text-[11px] text-navy-500">PNG, JPG, or WEBP up to 5 MB (stored privately).</p>
          {avatarError && <p className="text-[11px] text-rose-600">{avatarError}</p>}
        </div>
      </div>

      <div className="mt-5 grid gap-4 sm:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-semibold text-navy-700">Full Name</label>
          <input
            type="text"
            value={form.full_name}
            onChange={(e) => setForm({ ...form, full_name: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-navy-700">Preferred Language</label>
          <select
            value={form.preferred_language}
            onChange={(e) => setForm({ ...form, preferred_language: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.label}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-navy-700">Date of Birth</label>
          <input
            type="date"
            value={form.date_of_birth}
            onChange={(e) => setForm({ ...form, date_of_birth: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-navy-700">Gender</label>
          <select
            value={form.gender}
            onChange={(e) => setForm({ ...form, gender: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          >
            <option value="">Prefer not to specify</option>
            <option value="Female">Female</option>
            <option value="Male">Male</option>
            <option value="Non-binary">Non-binary</option>
            <option value="Other">Other</option>
          </select>
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-navy-700">Blood Group</label>
          <select
            value={form.blood_group}
            onChange={(e) => setForm({ ...form, blood_group: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          >
            <option value="">Unknown / Not set</option>
            {['A+', 'A-', 'B+', 'B-', 'AB+', 'AB-', 'O+', 'O-'].map((bg) => (
              <option key={bg} value={bg}>
                {bg}
              </option>
            ))}
          </select>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">Height (cm)</label>
            <input
              type="number"
              min="30"
              max="260"
              step="0.1"
              value={form.height_cm}
              onChange={(e) => setForm({ ...form, height_cm: e.target.value })}
              placeholder="e.g., 168"
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">Weight (kg)</label>
            <input
              type="number"
              min="2"
              max="400"
              step="0.1"
              value={form.weight_kg}
              onChange={(e) => setForm({ ...form, weight_kg: e.target.value })}
              placeholder="e.g., 64"
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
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
          <label className="mb-1 block text-xs font-semibold text-navy-700">Emergency Contact Name</label>
          <input
            type="text"
            value={form.emergency_contact_name}
            onChange={(e) => setForm({ ...form, emergency_contact_name: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-navy-700">Emergency Contact Phone</label>
          <input
            type="tel"
            value={form.emergency_contact_phone}
            onChange={(e) => setForm({ ...form, emergency_contact_phone: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          />
        </div>
        <div className="sm:col-span-2">
          <label className="mb-1 block text-xs font-semibold text-navy-700">Address</label>
          <input
            type="text"
            value={form.address}
            onChange={(e) => setForm({ ...form, address: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-navy-700">Allergies</label>
          <textarea
            rows={2}
            value={form.allergies}
            onChange={(e) => setForm({ ...form, allergies: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-navy-700">Existing Conditions</label>
          <textarea
            rows={2}
            value={form.existing_conditions}
            onChange={(e) => setForm({ ...form, existing_conditions: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-navy-700">Current Medications</label>
          <textarea
            rows={2}
            value={form.current_medications}
            onChange={(e) => setForm({ ...form, current_medications: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-navy-700">Medical History</label>
          <textarea
            rows={2}
            value={form.medical_history}
            onChange={(e) => setForm({ ...form, medical_history: e.target.value })}
            className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
          />
        </div>
      </div>

      <div className="mt-5 grid gap-3 rounded-lg bg-surface-50 p-4 sm:grid-cols-2">
        <label className="flex items-center gap-2 text-xs font-medium text-navy-800">
          <input
            type="checkbox"
            checked={form.isl_preferred}
            onChange={(e) => setForm({ ...form, isl_preferred: e.target.checked })}
          />
          Prefer Indian Sign Language (ISL) input during consultations
        </label>
        <label className="flex items-center gap-2 text-xs font-medium text-navy-800">
          <input
            type="checkbox"
            checked={form.captions}
            onChange={(e) => setForm({ ...form, captions: e.target.checked })}
          />
          Enable live translated captions
        </label>
        <label className="flex items-center gap-2 text-xs font-medium text-navy-800">
          <input
            type="checkbox"
            checked={form.high_contrast}
            onChange={(e) => setForm({ ...form, high_contrast: e.target.checked })}
          />
          High-contrast accessibility styling
        </label>
        <label className="flex items-center gap-2 text-xs font-semibold text-teal-800">
          <input
            type="checkbox"
            checked={form.consent_to_share_records}
            onChange={(e) => setForm({ ...form, consent_to_share_records: e.target.checked })}
          />
          Consent: allow my consulting doctors / verified QR scan to view medical summary
        </label>
      </div>

      {saveMutation.isError && (
        <p className="mt-3 text-xs text-rose-600">
          {saveMutation.error instanceof Error ? saveMutation.error.message : 'Save failed.'}
        </p>
      )}

      <div className="mt-5 flex justify-end">
        <button
          type="submit"
          disabled={saveMutation.isPending}
          className="inline-flex items-center gap-2 rounded-lg bg-navy-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
        >
          {saveMutation.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
          Save Profile &amp; Consent Settings
        </button>
      </div>
    </form>
  )
}

export function PatientHealthProfilePanel() {
  const { data: fullProfile, isLoading, error: loadError, refetch } = useQuery<FullProfileResponse>({
    queryKey: ['my-full-profile'],
    queryFn: () => apiRequest<FullProfileResponse>('/api/profiles/me'),
  })

  const { data: auditLogs = [] } = useQuery<AuditLogItem[]>({
    queryKey: ['my-audit-logs'],
    queryFn: () => apiRequest<AuditLogItem[]>('/api/audit-logs?limit=15'),
  })

  if (loadError) {
    return (
      <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 p-6 text-xs text-rose-800">
        <span>{classifyApiErrorMessage(loadError, 'Unable to load your health profile.')}</span>
        <button
          type="button"
          onClick={() => void refetch()}
          className="rounded border border-rose-300 bg-white px-3 py-1 font-semibold cursor-pointer"
        >
          Retry
        </button>
      </div>
    )
  }

  if (isLoading || !fullProfile) {
    return (
      <div className="rounded-xl border border-navy-200 bg-white p-8 text-center text-sm text-navy-600">
        Loading your health profile...
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <PatientHealthProfileForm key={fullProfile.updated_at} fullProfile={fullProfile} />

      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <h3 className="flex items-center gap-2 text-sm font-bold text-navy-900">
          <ShieldCheck className="h-4 w-4 text-teal-600" />
          Data Access &amp; Consent Audit Log
        </h3>
        {auditLogs.length === 0 ? (
          <p className="mt-3 text-xs text-navy-500">No recorded profile or QR access events yet.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {auditLogs.map((log) => (
              <div
                key={log.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-navy-100 bg-surface-50 px-3 py-2 text-xs"
              >
                <span className="font-medium text-navy-800">
                  {log.action} ({log.outcome})
                </span>
                <span className="text-navy-500">{new Date(log.created_at).toLocaleString()}</span>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
