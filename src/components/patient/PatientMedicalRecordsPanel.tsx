import { useState } from 'react'
import {
  AlertTriangle,
  Download,
  Eye,
  FileText,
  FolderOpen,
  Loader2,
  Trash2,
  UploadCloud,
} from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import {
  apiFetchBlob,
  apiRequest,
  classifyApiErrorMessage,
} from '../../services/apiClient'
import type {
  MedicalRecordCategory,
  MedicalRecordItem,
} from '../../types/telehealth'

const CATEGORIES: MedicalRecordCategory[] = [
  'Lab Reports',
  'Prescriptions',
  'Diagnosis',
  'Medical History',
  'Imaging Reports',
  'Other Documents',
]

export function PatientMedicalRecordsPanel() {
  const queryClient = useQueryClient()
  const [filterCategory, setFilterCategory] = useState<string>('All')
  const [title, setTitle] = useState('')
  const [category, setCategory] = useState<MedicalRecordCategory>('Lab Reports')
  const [recordDate, setRecordDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [description, setDescription] = useState('')
  const [file, setFile] = useState<File | null>(null)
  const [expandedId, setExpandedId] = useState<string | null>(null)
  const [actionError, setActionError] = useState<string | null>(null)
  const [uploadSuccess, setUploadSuccess] = useState<string | null>(null)

  const queryPath =
    filterCategory === 'All'
      ? '/api/medical-records'
      : `/api/medical-records?category=${encodeURIComponent(filterCategory)}`

  const {
    data: records = [],
    isLoading,
    error: loadError,
    refetch,
  } = useQuery<MedicalRecordItem[]>({
    queryKey: ['my-medical-records', filterCategory],
    queryFn: () => apiRequest<MedicalRecordItem[]>(queryPath),
  })

  const uploadMutation = useMutation({
    mutationFn: async () => {
      if (!title.trim()) throw new Error('Enter a document title.')
      if (!file) throw new Error('Choose a PDF, PNG, JPG, or WEBP file to upload.')
      const form = new FormData()
      form.append('title', title.trim())
      form.append('category', category)
      if (recordDate) form.append('record_date', recordDate)
      if (description.trim()) form.append('description', description.trim())
      form.append('file', file)
      return apiRequest<MedicalRecordItem>('/api/medical-records', {
        method: 'POST',
        body: form,
        timeoutMs: 30_000,
      })
    },
    onSuccess: async () => {
      setTitle('')
      setDescription('')
      setFile(null)
      setActionError(null)
      setUploadSuccess('Medical document uploaded and stored securely.')
      await queryClient.invalidateQueries({ queryKey: ['my-medical-records'] })
      window.setTimeout(() => setUploadSuccess(null), 4000)
    },
    onError: (err) => {
      setUploadSuccess(null)
      setActionError(classifyApiErrorMessage(err, 'Unable to upload medical record.'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: (recordId: string) =>
      apiRequest(`/api/medical-records/${recordId}`, { method: 'DELETE' }),
    onSuccess: async (_, recordId) => {
      if (expandedId === recordId) setExpandedId(null)
      await queryClient.invalidateQueries({ queryKey: ['my-medical-records'] })
    },
    onError: (err) => {
      setActionError(classifyApiErrorMessage(err, 'Unable to delete record.'))
    },
  })

  async function handleDownload(rec: MedicalRecordItem) {
    setActionError(null)
    try {
      const blob = await apiFetchBlob(`/api/medical-records/${rec.id}/download`)
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = rec.original_filename || `${rec.title}.pdf`
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch (err) {
      setActionError(classifyApiErrorMessage(err, 'Secure document download failed.'))
    }
  }

  return (
    <div className="space-y-6">
      <form
        onSubmit={(e) => {
          e.preventDefault()
          uploadMutation.mutate()
        }}
        className="rounded-xl border border-navy-200 bg-white p-6 shadow-xs"
      >
        <h2 className="flex items-center gap-2 text-lg font-bold text-navy-900">
          <UploadCloud className="h-5 w-5 text-teal-600" />
          Upload Private Medical Record
        </h2>
        <p className="mt-1 text-xs text-navy-500">
          Accepted formats: PDF, PNG, JPG, WEBP (up to 25 MB). Files are stored privately behind your authenticated session &mdash; zero public URLs.
        </p>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="mr-title" className="mb-1 block text-xs font-semibold text-navy-700">
              Record Title
            </label>
            <input
              id="mr-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Complete Blood Count (CBC)"
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <label htmlFor="mr-category" className="mb-1 block text-xs font-semibold text-navy-700">
              Category
            </label>
            <select
              id="mr-category"
              value={category}
              onChange={(e) => setCategory(e.target.value as MedicalRecordCategory)}
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            >
              {CATEGORIES.map((cat) => (
                <option key={cat} value={cat}>
                  {cat}
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="mr-date" className="mb-1 block text-xs font-semibold text-navy-700">
              Document Date
            </label>
            <input
              id="mr-date"
              type="date"
              value={recordDate}
              onChange={(e) => setRecordDate(e.target.value)}
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <label htmlFor="mr-file" className="mb-1 block text-xs font-semibold text-navy-700">
              Select Document (PDF or Image)
            </label>
            <input
              id="mr-file"
              type="file"
              accept=".pdf,image/png,image/jpeg,image/webp,application/pdf"
              onChange={(e) => setFile(e.target.files?.[0] || null)}
              className="w-full rounded-lg border border-navy-200 bg-surface-50 px-3 py-1.5 text-xs text-navy-800"
            />
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="mr-desc" className="mb-1 block text-xs font-semibold text-navy-700">
              Description / Notes (Optional)
            </label>
            <textarea
              id="mr-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Diagnostic lab name, ordering physician, or key context..."
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
        </div>

        {actionError && (
          <p role="alert" className="mt-3 flex items-center gap-1.5 text-xs font-medium text-rose-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {actionError}
          </p>
        )}
        {uploadSuccess && (
          <p className="mt-3 text-xs font-semibold text-teal-700">{uploadSuccess}</p>
        )}

        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={uploadMutation.isPending}
            className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50 cursor-pointer"
          >
            {uploadMutation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {uploadMutation.isPending ? 'Uploading...' : 'Upload Medical Record'}
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-100 pb-4">
          <h3 className="flex items-center gap-2 text-base font-bold text-navy-900">
            <FolderOpen className="h-4 w-4 text-teal-600" />
            Stored Medical Records
          </h3>
          <div className="flex flex-wrap gap-1.5">
            {['All', ...CATEGORIES].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setFilterCategory(cat)}
                className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold cursor-pointer ${
                  filterCategory === cat
                    ? 'bg-navy-900 text-white'
                    : 'border border-navy-200 bg-surface-50 text-navy-700 hover:bg-navy-50'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>
        </div>

        {isLoading ? (
          <p className="py-6 text-center text-xs text-navy-500">Loading your medical records...</p>
        ) : loadError ? (
          <div role="alert" className="mt-4 flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <span>{classifyApiErrorMessage(loadError, 'Unable to load medical records.')}</span>
            <button
              type="button"
              onClick={() => void refetch()}
              className="rounded border border-rose-300 bg-white px-2.5 py-1 font-semibold cursor-pointer"
            >
              Retry
            </button>
          </div>
        ) : records.length === 0 ? (
          <div className="py-8 text-center">
            <FileText className="mx-auto h-7 w-7 text-navy-300" />
            <p className="mt-2 text-xs font-semibold text-navy-800">No medical records uploaded yet</p>
            <p className="mt-1 text-[11px] text-navy-500">
              Upload lab reports, prescriptions, imaging scans, or summaries above.
            </p>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            {records.map((rec) => {
              const expanded = expandedId === rec.id
              return (
                <div
                  key={rec.id}
                  className="rounded-xl border border-navy-100 bg-surface-50 p-4"
                >
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-navy-900">{rec.title}</span>
                        <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[10px] font-semibold text-teal-800">
                          {rec.category}
                        </span>
                        <span className="rounded bg-white px-2 py-0.5 text-[10px] font-medium text-navy-600">
                          OCR: {rec.ocr_status === 'completed' ? 'Extracted' : rec.ocr_status === 'not_configured' ? 'Disabled (Optional)' : rec.ocr_status === 'failed' ? 'Failed' : 'N/A'}
                        </span>
                      </div>
                      <p className="mt-1 text-xs text-navy-500">
                        {rec.record_date ? new Date(rec.record_date).toLocaleDateString() : 'Undated'} &bull;{' '}
                        {rec.original_filename} ({Math.max(1, Math.round(rec.file_size_bytes / 1024))} KB)
                      </p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setExpandedId(expanded ? null : rec.id)}
                        className="inline-flex items-center gap-1 rounded-lg border border-navy-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-navy-700 hover:bg-navy-50 cursor-pointer"
                      >
                        <Eye className="h-3.5 w-3.5" /> {expanded ? 'Hide Details' : 'View Details'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDownload(rec)}
                        className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                      >
                        <Download className="h-3.5 w-3.5" /> Download
                      </button>
                      <button
                        type="button"
                        disabled={deleteMutation.isPending}
                        onClick={() => deleteMutation.mutate(rec.id)}
                        aria-label={`Delete ${rec.title}`}
                        className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" /> Delete
                      </button>
                    </div>
                  </div>
                  {expanded && (
                    <div className="mt-3 rounded-lg border border-navy-100 bg-white p-3 text-xs text-navy-700 space-y-1.5">
                      {rec.description && (
                        <p>
                          <strong>Description:</strong> {rec.description}
                        </p>
                      )}
                      <p>
                        <strong>SHA-256 Integrity:</strong>{' '}
                        <code className="font-mono text-[11px]">{rec.checksum_sha256.slice(0, 16)}...</code>
                      </p>
                      {rec.ocr_text && (
                        <div className="rounded bg-surface-50 p-2">
                          <strong>Extracted OCR Text:</strong>
                          <pre className="mt-1 whitespace-pre-wrap font-sans text-[11px] text-navy-800">
                            {rec.ocr_text}
                          </pre>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
