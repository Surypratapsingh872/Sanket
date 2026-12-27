import { useEffect, useRef, useState } from 'react'
import {
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Pause,
  Play,
  Send,
  Square,
  Trash2,
  Upload,
  Video,
} from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import {
  apiRequest,
  classifyApiErrorMessage,
} from '../../services/apiClient'
import type { DoctorPublicSummary, PatientQueryItem } from '../../types/telehealth'

type QueryKind = 'video_isl' | 'audio' | 'text' | 'document' | 'image'

interface PatientQueryRecorderPanelProps {
  preselectedDoctorId?: string | null
}

export function PatientQueryRecorderPanel({
  preselectedDoctorId = null,
}: PatientQueryRecorderPanelProps) {
  const queryClient = useQueryClient()
  const [queryType, setQueryType] = useState<QueryKind>('video_isl')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [medicalContext, setMedicalContext] = useState('')
  const [doctorIdOverride, setDoctorIdOverride] = useState<string | null>(null)
  const doctorId = doctorIdOverride ?? preselectedDoctorId ?? ''
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'paused' | 'ready'>('idle')
  const [elapsedSec, setElapsedSec] = useState(0)
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null)
  const [uploadedAudioFile, setUploadedAudioFile] = useState<File | null>(null)
  const [attachmentFile, setAttachmentFile] = useState<File | null>(null)
  const [transcriptDraft, setTranscriptDraft] = useState('')
  const [transcribing, setTranscribing] = useState(false)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [submitNotice, setSubmitNotice] = useState<string | null>(null)

  const mediaRecorderRef = useRef<MediaRecorder | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const chunksRef = useRef<BlobPart[]>([])
  const timerRef = useRef<number | null>(null)
  const liveVideoRef = useRef<HTMLVideoElement | null>(null)

  const { data: doctors = [] } = useQuery<DoctorPublicSummary[]>({
    queryKey: ['verified-doctors-for-query'],
    queryFn: () => apiRequest<DoctorPublicSummary[]>('/api/doctors/verified'),
  })

  const {
    data: myQueries = [],
    isLoading: loadingQueries,
    error: listError,
    refetch,
  } = useQuery<PatientQueryItem[]>({
    queryKey: ['my-patient-queries'],
    queryFn: () => apiRequest<PatientQueryItem[]>('/api/queries'),
  })

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current)
      streamRef.current?.getTracks().forEach((t) => t.stop())
      if (previewUrl) URL.revokeObjectURL(previewUrl)
    }
  }, [previewUrl])

  async function startRecording() {
    setError(null)
    clearRecording()
    try {
      const constraints: MediaStreamConstraints =
        queryType === 'audio'
          ? { audio: true, video: false }
          : { audio: true, video: { width: 640, height: 480 } }
      const stream = await navigator.mediaDevices.getUserMedia(constraints)
      streamRef.current = stream
      if (liveVideoRef.current && queryType === 'video_isl') {
        liveVideoRef.current.srcObject = stream
        void liveVideoRef.current.play().catch(() => {})
      }

      const mimeType =
        queryType === 'audio'
          ? MediaRecorder.isTypeSupported('audio/webm')
            ? 'audio/webm'
            : ''
          : MediaRecorder.isTypeSupported('video/webm')
            ? 'video/webm'
            : ''

      const recorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream)
      chunksRef.current = []
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data)
      }
      recorder.onstop = () => {
        const finalMime = recorder.mimeType || (queryType === 'audio' ? 'audio/webm' : 'video/webm')
        const blob = new Blob(chunksRef.current, { type: finalMime })
        setRecordedBlob(blob)
        const url = URL.createObjectURL(blob)
        setPreviewUrl(url)
        setRecordingState('ready')
        stream.getTracks().forEach((t) => t.stop())
        streamRef.current = null
      }
      recorder.start(250)
      mediaRecorderRef.current = recorder
      setElapsedSec(0)
      setRecordingState('recording')
      timerRef.current = window.setInterval(() => setElapsedSec((s) => s + 1), 1000)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to start camera/microphone recording.')
    }
  }

  function pauseOrResumeRecording() {
    const rec = mediaRecorderRef.current
    if (!rec) return
    if (rec.state === 'recording') {
      rec.pause()
      if (timerRef.current) window.clearInterval(timerRef.current)
      setRecordingState('paused')
    } else if (rec.state === 'paused') {
      rec.resume()
      timerRef.current = window.setInterval(() => setElapsedSec((s) => s + 1), 1000)
      setRecordingState('recording')
    }
  }

  function stopRecording() {
    if (timerRef.current) window.clearInterval(timerRef.current)
    mediaRecorderRef.current?.stop()
  }

  function clearRecording() {
    if (previewUrl) URL.revokeObjectURL(previewUrl)
    setPreviewUrl(null)
    setRecordedBlob(null)
    setUploadedAudioFile(null)
    setElapsedSec(0)
    setRecordingState('idle')
  }

  async function handleTranscribeAudio() {
    const audioSource = recordedBlob || uploadedAudioFile
    if (!audioSource) return
    setTranscribing(true)
    setError(null)
    try {
      const form = new FormData()
      form.append(
        'file',
        audioSource,
        uploadedAudioFile?.name || 'patient-voice.webm',
      )
      form.append('language', 'en')
      const res = await apiRequest<{ text?: string; error?: string }>('/api/speech/transcribe', {
        method: 'POST',
        body: form,
      })
      if (res.text) {
        setTranscriptDraft(res.text)
      } else {
        setError(res.error || 'No speech transcription produced; you can type your transcript manually below.')
      }
    } catch (err) {
      setError(classifyApiErrorMessage(err, 'Audio transcription unavailable; type transcript manually.'))
    } finally {
      setTranscribing(false)
    }
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!title.trim()) {
      setError('Enter a clear query subject before submitting.')
      return
    }
    if (queryType === 'video_isl' && !recordedBlob) {
      setError('Record your ISL video query before submitting.')
      return
    }
    if (queryType === 'audio' && !recordedBlob && !uploadedAudioFile) {
      setError('Record a voice query or upload an audio file before submitting.')
      return
    }
    if ((queryType === 'document' || queryType === 'image') && !attachmentFile) {
      setError(`Select a ${queryType === 'document' ? 'PDF document' : 'medical image'} to attach.`)
      return
    }

    setSubmitting(true)
    setError(null)
    setSubmitNotice(null)
    try {
      const form = new FormData()
      form.append('title', title.trim())
      if (description.trim()) form.append('description', description.trim())
      if (medicalContext.trim()) form.append('medical_context', medicalContext.trim())
      if (transcriptDraft.trim()) form.append('transcript_override', transcriptDraft.trim())
      form.append('query_type', queryType)
      if (doctorId) form.append('doctor_id', doctorId)

      const primaryMedia = recordedBlob || uploadedAudioFile
      if (primaryMedia) {
        form.append('duration_seconds', String(elapsedSec))
        form.append(
          'media_file',
          primaryMedia,
          uploadedAudioFile?.name || (queryType === 'audio' ? 'patient-query.webm' : 'patient-isl-query.webm'),
        )
      }
      if (attachmentFile) {
        form.append('attachment_file', attachmentFile, attachmentFile.name)
      }

      const saved = await apiRequest<PatientQueryItem>('/api/queries', {
        method: 'POST',
        body: form,
        timeoutMs: 30_000,
      })

      setTitle('')
      setDescription('')
      setMedicalContext('')
      setTranscriptDraft('')
      setAttachmentFile(null)
      clearRecording()
      setSubmitNotice(
        saved.doctor_name
          ? `Query delivered to ${saved.doctor_name} (status: ${saved.status}).`
          : `Query saved (status: ${saved.status}).`,
      )
      await queryClient.invalidateQueries({ queryKey: ['my-patient-queries'] })
    } catch (err) {
      setError(classifyApiErrorMessage(err, 'Query submission failed.'))
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="space-y-6">
      <form onSubmit={(e) => void handleSubmit(e)} className="rounded-xl border border-navy-200 bg-white p-6">
        <h2 className="text-lg font-bold text-navy-900">
          Send Patient Query to Verified Doctor
        </h2>
        <p className="mt-1 text-xs text-navy-500">
          Send ISL video, recorded or uploaded voice, written text, medical documents, or symptom photos privately to your chosen clinician.
        </p>

        <div className="mt-4 flex flex-wrap gap-2">
          {(
            [
              { id: 'video_isl', label: 'ISL Video', icon: Video },
              { id: 'audio', label: 'Voice Audio', icon: Mic },
              { id: 'text', label: 'Written Text', icon: FileText },
              { id: 'document', label: 'Document (PDF)', icon: FileText },
              { id: 'image', label: 'Medical Image', icon: ImageIcon },
            ] as const
          ).map((item) => {
            const Icon = item.icon
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setQueryType(item.id)
                  clearRecording()
                  setError(null)
                }}
                className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold cursor-pointer ${
                  queryType === item.id
                    ? 'border-teal-600 bg-teal-600 text-white'
                    : 'border-navy-200 bg-surface-50 text-navy-800'
                }`}
              >
                <Icon className="h-3.5 w-3.5" />
                {item.label}
              </button>
            )
          })}
        </div>

        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <div>
            <label htmlFor="query-title" className="mb-1 block text-xs font-semibold text-navy-700">
              Query Subject
            </label>
            <input
              id="query-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g., Persistent skin rash or fever"
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <label htmlFor="query-doctor" className="mb-1 block text-xs font-semibold text-navy-700">
              Target Verified Doctor
            </label>
            <select
              id="query-doctor"
              value={doctorId}
              onChange={(e) => setDoctorIdOverride(e.target.value)}
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            >
              <option value="">Select verified doctor...</option>
              {doctors.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.full_name || 'Verified Clinician'} ({d.specialization})
                </option>
              ))}
            </select>
          </div>
          <div>
            <label htmlFor="query-desc" className="mb-1 block text-xs font-semibold text-navy-700">
              Query Message / Written Details
            </label>
            <textarea
              id="query-desc"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="Describe symptoms, timeline, or question..."
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
          <div>
            <label htmlFor="query-context" className="mb-1 block text-xs font-semibold text-navy-700">
              Medical Context (Allergies, Meds, Vitals — Optional)
            </label>
            <textarea
              id="query-context"
              rows={2}
              value={medicalContext}
              onChange={(e) => setMedicalContext(e.target.value)}
              placeholder="e.g., Known allergy to penicillin; temp 101°F"
              className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900"
            />
          </div>
        </div>

        {(queryType === 'video_isl' || queryType === 'audio') && (
          <div className="mt-4 rounded-xl border border-navy-200 bg-surface-50 p-4 space-y-3">
            {queryType === 'video_isl' && (recordingState === 'recording' || recordingState === 'paused') && (
              <video
                ref={liveVideoRef}
                muted
                playsInline
                className="max-h-56 w-full rounded-lg bg-navy-950 object-cover"
              />
            )}

            {previewUrl && recordingState === 'ready' && (
              <div>
                {queryType === 'video_isl' ? (
                  <video src={previewUrl} controls className="max-h-56 w-full rounded-lg bg-navy-950" />
                ) : (
                  <audio src={previewUrl} controls className="w-full" />
                )}
              </div>
            )}

            <div className="flex flex-wrap items-center gap-2">
              {recordingState === 'idle' && (
                <button
                  type="button"
                  onClick={() => void startRecording()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                >
                  {queryType === 'video_isl' ? <Video className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  Start Recording
                </button>
              )}

              {(recordingState === 'recording' || recordingState === 'paused') && (
                <>
                  <button
                    type="button"
                    onClick={pauseOrResumeRecording}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-navy-300 bg-white px-3 py-1.5 text-xs font-semibold text-navy-800 cursor-pointer"
                  >
                    {recordingState === 'paused' ? <Play className="h-3.5 w-3.5" /> : <Pause className="h-3.5 w-3.5" />}
                    {recordingState === 'paused' ? 'Resume' : 'Pause'}
                  </button>
                  <button
                    type="button"
                    onClick={stopRecording}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                  >
                    <Square className="h-3.5 w-3.5" /> Stop ({elapsedSec}s)
                  </button>
                </>
              )}

              {recordingState === 'ready' && (
                <>
                  <span className="text-xs font-medium text-teal-700">
                    Recording ready ({elapsedSec}s, {Math.round((recordedBlob?.size || 0) / 1024)} KB)
                  </span>
                  <button
                    type="button"
                    onClick={clearRecording}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 text-xs font-medium text-rose-700 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Re-record
                  </button>
                </>
              )}

              {queryType === 'audio' && (
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-navy-200 bg-white px-3 py-1.5 text-xs font-semibold text-navy-700 hover:bg-navy-50">
                  <Upload className="h-3.5 w-3.5 text-teal-600" />
                  {uploadedAudioFile ? uploadedAudioFile.name : 'Or Upload Audio File'}
                  <input
                    type="file"
                    accept="audio/webm,audio/mp3,audio/mpeg,audio/wav,audio/ogg,audio/mp4"
                    className="hidden"
                    onChange={(e) => {
                      const f = e.target.files?.[0] || null
                      setUploadedAudioFile(f)
                      if (f) {
                        setRecordedBlob(null)
                        setPreviewUrl(URL.createObjectURL(f))
                        setRecordingState('ready')
                      }
                    }}
                  />
                </label>
              )}

              {queryType === 'audio' && (recordedBlob || uploadedAudioFile) && (
                <button
                  type="button"
                  disabled={transcribing}
                  onClick={() => void handleTranscribeAudio()}
                  className="inline-flex items-center gap-1 rounded-lg bg-navy-800 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-700 disabled:opacity-50 cursor-pointer"
                >
                  {transcribing && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
                  Transcribe Audio Preview
                </button>
              )}
            </div>

            {queryType === 'audio' && (
              <div>
                <label htmlFor="query-transcript" className="mb-1 block text-xs font-semibold text-navy-700">
                  Voice Transcript Preview (Review / Edit Before Sending)
                </label>
                <textarea
                  id="query-transcript"
                  rows={2}
                  value={transcriptDraft}
                  onChange={(e) => setTranscriptDraft(e.target.value)}
                  placeholder="Optional transcript generated via STT or typed for clarity..."
                  className="w-full rounded-lg border border-navy-200 bg-white px-3 py-2 text-xs text-navy-900"
                />
              </div>
            )}
          </div>
        )}

        {/* Supporting Document or Image attachment */}
        <div className="mt-4 rounded-xl border border-navy-100 bg-surface-50 p-3.5">
          <label htmlFor="query-attachment" className="mb-1 block text-xs font-semibold text-navy-700">
            {queryType === 'document'
              ? 'Attach Medical PDF Document (Required)'
              : queryType === 'image'
                ? 'Attach Symptom / Medical Image (Required)'
                : 'Attach Supporting PDF or Image (Optional)'}
          </label>
          <input
            id="query-attachment"
            type="file"
            accept={
              queryType === 'document'
                ? '.pdf,application/pdf'
                : queryType === 'image'
                  ? 'image/png,image/jpeg,image/webp'
                  : '.pdf,application/pdf,image/png,image/jpeg,image/webp'
            }
            onChange={(e) => setAttachmentFile(e.target.files?.[0] || null)}
            className="w-full text-xs text-navy-800"
          />
        </div>

        {error && <p role="alert" className="mt-3 text-xs font-medium text-rose-700">{error}</p>}
        {submitNotice && <p role="status" className="mt-3 text-xs font-semibold text-teal-700">{submitNotice}</p>}

        <div className="mt-4 flex justify-end">
          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" />
            {submitting ? 'Submitting Query...' : 'Push Query to Doctor'}
          </button>
        </div>
      </form>

      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <h3 className="text-base font-bold text-navy-900">Submitted Queries &amp; Doctor Responses</h3>
        {loadingQueries ? (
          <p className="mt-3 text-xs text-navy-500">Loading queries...</p>
        ) : listError ? (
          <div role="alert" className="mt-3 flex items-center justify-between rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <span>{classifyApiErrorMessage(listError, 'Unable to load queries.')}</span>
            <button type="button" onClick={() => void refetch()} className="rounded border bg-white px-2.5 py-1 font-semibold">
              Retry
            </button>
          </div>
        ) : myQueries.length === 0 ? (
          <p className="mt-3 text-xs text-navy-500">You have not submitted any queries yet.</p>
        ) : (
          <div className="mt-4 space-y-3">
            {myQueries.map((q) => (
              <div key={q.id} className="rounded-lg border border-navy-100 bg-surface-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-sm font-bold text-navy-900">{q.title}</span>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold uppercase text-teal-700">
                    {q.status.replace(/_/g, ' ')}
                  </span>
                </div>
                <p className="mt-1 text-xs text-navy-500">
                  Type: {q.query_type}
                  {q.doctor_name ? ` · To: ${q.doctor_name}` : ''}
                  {q.isl_status ? ` · ISL: ${q.isl_status}` : q.summary ? ` · ${q.summary}` : ''}
                </p>
                {q.medical_context && (
                  <p className="mt-1 text-xs text-navy-600">
                    <strong>Context:</strong> {q.medical_context}
                  </p>
                )}
                {q.transcript && (
                  <p className="mt-1 text-xs text-navy-700">
                    <strong>Transcript:</strong> {q.transcript}
                  </p>
                )}
                {q.doctor_response && (
                  <div className="mt-2 rounded-lg border border-teal-200 bg-white p-2.5 text-xs text-navy-800">
                    <span className="font-semibold text-teal-800">Doctor Response:</span> {q.doctor_response}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
