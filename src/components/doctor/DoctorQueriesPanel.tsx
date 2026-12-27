import { useState } from 'react'
import { MessageSquareReply, Play, Sparkles } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiFetchBlob, apiRequest } from '../../services/apiClient'
import type { PatientQueryItem } from '../../types/telehealth'

export function DoctorQueriesPanel() {
  const queryClient = useQueryClient()
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'responded' | 'closed'>('all')
  const [responses, setResponses] = useState<Record<string, string>>({})
  const [selectedStatuses, setSelectedStatuses] = useState<Record<string, string>>({})
  const [aiSummaries, setAiSummaries] = useState<Record<string, string>>({})
  const [mediaUrls, setMediaUrls] = useState<
    Record<string, { url: string; kind: 'audio' | 'video' | 'document' | 'image' }>
  >({})

  const { data: queries = [], isLoading } = useQuery<PatientQueryItem[]>({
    queryKey: ['doctor-patient-queries'],
    queryFn: () => apiRequest<PatientQueryItem[]>('/api/queries'),
  })

  const filteredQueries = queries.filter((q) => {
    if (statusFilter === 'pending') return ['submitted', 'received', 'under_review'].includes(q.status)
    if (statusFilter === 'responded') return q.status === 'responded'
    if (statusFilter === 'closed') return q.status === 'closed'
    return true
  })

  const respondMutation = useMutation({
    mutationFn: ({ id, status, text }: { id: string; status: string; text?: string }) =>
      apiRequest(`/api/queries/${id}/respond`, {
        method: 'POST',
        body: JSON.stringify({ status, doctor_response: text || null }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['doctor-patient-queries'] })
      await queryClient.invalidateQueries({ queryKey: ['doctor-dashboard-summary'] })
    },
  })

  const aiAnalyzeMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest<{
        provider: string
        analysis: { ai_interpretation: { structured_summary: string; red_flags: string[] } }
      }>(`/api/queries/${id}/ai-analyze`, { method: 'POST' }),
    onSuccess: async (res, id) => {
      const rf = res.analysis.ai_interpretation.red_flags
      setAiSummaries((prev) => ({
        ...prev,
        [id]: `${res.analysis.ai_interpretation.structured_summary}${rf.length ? ` [RED FLAGS: ${rf.join(' ')}]` : ''} (${res.provider})`,
      }))
      await queryClient.invalidateQueries({ queryKey: ['doctor-patient-queries'] })
    },
  })

  async function loadPrivateMedia(
    queryId: string,
    mediaId: string,
    kind: 'audio' | 'video' | 'document' | 'image',
  ) {
    const blob = await apiFetchBlob(`/api/queries/${queryId}/media/${mediaId}`)
    const url = URL.createObjectURL(blob)
    setMediaUrls((prev) => ({ ...prev, [queryId]: { url, kind } }))
  }

  return (
    <div className="rounded-xl border border-navy-200 bg-white p-6">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-100 pb-3">
        <div>
          <h2 className="text-lg font-bold text-navy-900">Patient Query Queue</h2>
          <p className="text-xs text-navy-500">
            Private media streams require authenticated clinician access and are audit-logged.
          </p>
        </div>
        <div className="flex flex-wrap gap-1.5" role="tablist" aria-label="Filter patient queries">
          {(['all', 'pending', 'responded', 'closed'] as const).map((key) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={statusFilter === key}
              onClick={() => setStatusFilter(key)}
              className={`rounded-lg px-3 py-1 text-xs font-semibold capitalize cursor-pointer ${
                statusFilter === key
                  ? 'bg-navy-900 text-white'
                  : 'border border-navy-200 bg-surface-50 text-navy-700'
              }`}
            >
              {key}
            </button>
          ))}
        </div>
      </div>

      {isLoading ? (
        <p className="mt-4 text-xs text-navy-500">Loading queries...</p>
      ) : filteredQueries.length === 0 ? (
        <p className="mt-4 text-xs text-navy-500">No patient queries matching this filter.</p>
      ) : (
        <div className="mt-4 space-y-4">
          {filteredQueries.map((q) => {
            const mediaItem = q.media[0]
            const loaded = mediaUrls[q.id]
            return (
              <div key={q.id} className="rounded-xl border border-navy-100 bg-surface-50 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <p className="text-sm font-bold text-navy-900">{q.title}</p>
                    <p className="text-xs text-navy-500">
                      Patient: {q.patient_name || 'Patient'} &bull; Type: {q.query_type}
                      {q.isl_status ? ` • ISL: ${q.isl_status}` : ''}
                    </p>
                  </div>
                  <span className="rounded-full bg-white px-2.5 py-0.5 text-[11px] font-semibold uppercase text-teal-700">
                    {q.status.replace(/_/g, ' ')}
                  </span>
                </div>

                {q.description && <p className="mt-2 text-xs text-navy-700">{q.description}</p>}
                {q.medical_context && (
                  <p className="mt-1.5 text-xs text-navy-600">
                    <strong>Medical Context:</strong> {q.medical_context}
                  </p>
                )}
                {q.transcript && (
                  <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded bg-white p-2 text-xs text-navy-800">
                    <span>
                      <strong>Machine Draft / Transcript:</strong> {q.transcript}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setResponses((prev) => ({
                          ...prev,
                          [q.id]: prev[q.id]?.trim() ? prev[q.id] : `Reviewed query: "${q.transcript}" — `,
                        }))
                      }
                      className="font-semibold text-teal-700 hover:underline cursor-pointer"
                    >
                      Edit Draft in Reply
                    </button>
                  </div>
                )}

                {mediaItem && (
                  <div className="mt-3">
                    {!loaded ? (
                      <button
                        type="button"
                        onClick={() => void loadPrivateMedia(q.id, mediaItem.id, mediaItem.media_kind)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-navy-200 bg-white px-3 py-1.5 text-xs font-semibold text-navy-800 hover:bg-navy-50"
                      >
                        <Play className="h-3.5 w-3.5" /> Load Authenticated {mediaItem.media_kind.toUpperCase()}
                      </button>
                    ) : loaded.kind === 'video' ? (
                      <video src={loaded.url} controls className="max-h-56 rounded-lg bg-navy-950" />
                    ) : loaded.kind === 'audio' ? (
                      <audio src={loaded.url} controls className="w-full" />
                    ) : loaded.kind === 'image' ? (
                      <img src={loaded.url} alt="Patient attachment" className="max-h-64 rounded-lg border border-navy-200" />
                    ) : (
                      <a
                        href={loaded.url}
                        download={`patient-query-${q.id.slice(0, 8)}.pdf`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700"
                      >
                        Download Attached Document
                      </a>
                    )}
                  </div>
                )}

                {(aiSummaries[q.id] || q.summary) && (
                  <p className="mt-2 rounded border border-teal-200 bg-teal-50/50 p-2 text-xs text-teal-950">
                    <strong>AI Clinical Summary (Review Only):</strong> {aiSummaries[q.id] || q.summary}
                  </p>
                )}

                <div className="mt-3 flex flex-wrap gap-2">
                  <select
                    aria-label={`Query status for ${q.title}`}
                    value={selectedStatuses[q.id] ?? (q.status === 'submitted' || q.status === 'received' ? 'responded' : q.status)}
                    onChange={(e) => setSelectedStatuses((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    className="rounded-lg border border-navy-200 bg-white px-2.5 py-1.5 text-xs font-medium text-navy-800"
                  >
                    <option value="under_review">Mark Under Review</option>
                    <option value="responded">Responded</option>
                    <option value="closed">Close Query</option>
                  </select>
                  <input
                    type="text"
                    value={responses[q.id] ?? q.doctor_response ?? ''}
                    onChange={(e) => setResponses((prev) => ({ ...prev, [q.id]: e.target.value }))}
                    placeholder="Write clinical guidance or follow-up response..."
                    className="min-w-60 flex-1 rounded-lg border border-navy-200 bg-white px-3 py-1.5 text-xs"
                  />
                  <button
                    type="button"
                    disabled={aiAnalyzeMutation.isPending}
                    onClick={() => aiAnalyzeMutation.mutate(q.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-teal-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-teal-800 hover:bg-teal-50 cursor-pointer"
                  >
                    <Sparkles className="h-3.5 w-3.5" /> Analyze with AI
                  </button>
                  <button
                    type="button"
                    disabled={respondMutation.isPending}
                    onClick={() =>
                      respondMutation.mutate({
                        id: q.id,
                        status:
                          selectedStatuses[q.id] ??
                          (q.status === 'submitted' || q.status === 'received' ? 'responded' : q.status),
                        text: responses[q.id] ?? q.doctor_response ?? '',
                      })
                    }
                    className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
                  >
                    <MessageSquareReply className="h-3.5 w-3.5" /> Save &amp; Send
                  </button>
                </div>
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
