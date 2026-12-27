import { useState } from 'react'
import { AlertTriangle, Bot, FilePlus2, Loader2, Send, Sparkles } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { apiRequest, classifyApiErrorMessage } from '../../services/apiClient'
import type { DoctorAssignedPatient, PatientQueryItem } from '../../types/telehealth'

interface AiAnalysisPayload {
  id: string
  query_id: string
  provider: string
  disclaimer: string
  created_at: string
  analysis: {
    patient_reported: {
      complaint_title?: string | null
      verbatim_description?: string | null
      symptoms_detected?: string[]
      durations_detected?: string[]
      severities_detected?: string[]
      negations_preserved?: string[]
    }
    extracted_document_info: {
      ocr_status: string
      ocr_note: string
      query_attachments_count: number
      patient_records_count: number
      record_titles?: string[]
    }
    ai_interpretation: {
      structured_summary: string
      red_flags: string[]
      follow_up_questions: string[]
      differential_considerations_note: string
      suggested_investigations: string[]
      draft_care_plan: string
      llm_narrative?: string
    }
    missing_or_uncertain_info: string[]
    source_references: Array<{ title: string; source_name: string; score: number; snippet: string }>
    uncertainty_note: string
  }
}

interface ChatTurn {
  role: 'doctor' | 'assistant'
  text: string
  provider?: string
  disclaimer?: string
  missingInfo?: string[]
}

interface DoctorAiAssistantPanelProps {
  onOpenRxTab?: (patientId: string, consultationId?: string | null) => void
}

export function DoctorAiAssistantPanel({ onOpenRxTab }: DoctorAiAssistantPanelProps) {
  const queryClient = useQueryClient()
  const [selectedPatientId, setSelectedPatientId] = useState('')
  const [selectedQueryId, setSelectedQueryId] = useState('')
  const [chatInput, setChatInput] = useState('')
  const [chatTurns, setChatTurns] = useState<ChatTurn[]>([])
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)

  const { data: providerStatus } = useQuery<{ provider: string; mode: string; note?: string }>({
    queryKey: ['doctor-ai-provider-status'],
    queryFn: () => apiRequest('/api/doctor-assistant/status'),
  })

  const { data: patients = [] } = useQuery<DoctorAssignedPatient[]>({
    queryKey: ['doctor-assigned-patients'],
    queryFn: () => apiRequest<DoctorAssignedPatient[]>('/api/doctors/me/patients'),
  })

  const { data: queries = [] } = useQuery<PatientQueryItem[]>({
    queryKey: ['doctor-patient-queries'],
    queryFn: () => apiRequest<PatientQueryItem[]>('/api/queries'),
  })

  const effectivePatientId = selectedPatientId || patients[0]?.patient_id || queries[0]?.patient_id || ''
  const patientQueries = queries.filter((q) => !effectivePatientId || q.patient_id === effectivePatientId)
  const effectiveQueryId = selectedQueryId || patientQueries[0]?.id || ''

  const { data: latestAnalysis, refetch: refetchAnalysis } = useQuery<AiAnalysisPayload | null>({
    queryKey: ['query-ai-analysis', effectiveQueryId],
    enabled: Boolean(effectiveQueryId),
    queryFn: () => apiRequest<AiAnalysisPayload | null>(`/api/queries/${effectiveQueryId}/ai-analysis`),
  })

  const analyzeMutation = useMutation({
    mutationFn: () => apiRequest<AiAnalysisPayload>(`/api/queries/${effectiveQueryId}/ai-analyze`, { method: 'POST' }),
    onSuccess: async () => {
      setFeedback({ type: 'ok', text: 'Structured AI clinical analysis generated (decision support only).' })
      await refetchAnalysis()
      await queryClient.invalidateQueries({ queryKey: ['doctor-patient-queries'] })
    },
    onError: (err) => setFeedback({ type: 'err', text: classifyApiErrorMessage(err, 'AI analysis failed.') }),
  })

  const draftRxMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/prescriptions/ai-draft', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: effectivePatientId,
          query_id: effectiveQueryId || null,
          clinical_note: latestAnalysis?.analysis.ai_interpretation.structured_summary || null,
        }),
      }),
    onSuccess: async () => {
      setFeedback({ type: 'ok', text: 'Unpublished AI prescription draft created. Review & edit before publishing.' })
      await queryClient.invalidateQueries({ queryKey: ['doctor-prescriptions'] })
      if (effectivePatientId && onOpenRxTab) {
        onOpenRxTab(effectivePatientId, null)
      }
    },
    onError: (err) => setFeedback({ type: 'err', text: classifyApiErrorMessage(err, 'Unable to create draft prescription.') }),
  })

  const chatMutation = useMutation({
    mutationFn: (msg: string) =>
      apiRequest<{
        provider: string
        reply: string
        missing_info: string[]
        disclaimer: string
      }>('/api/doctor-assistant/chat', {
        method: 'POST',
        body: JSON.stringify({
          patient_id: effectivePatientId,
          query_id: effectiveQueryId || null,
          message: msg,
        }),
      }),
    onSuccess: (res) => {
      setChatTurns((prev) => [
        ...prev,
        { role: 'assistant', text: res.reply, provider: res.provider, disclaimer: res.disclaimer, missingInfo: res.missing_info },
      ])
    },
    onError: (err) => setFeedback({ type: 'err', text: classifyApiErrorMessage(err, 'Contextual chat failed.') }),
  })

  function handleSendChat(e: React.FormEvent) {
    e.preventDefault()
    if (!chatInput.trim() || !effectivePatientId) return
    const text = chatInput.trim()
    setChatInput('')
    setChatTurns((prev) => [...prev, { role: 'doctor', text }])
    chatMutation.mutate(text)
  }

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-navy-100 pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-navy-900">
              <Bot className="h-5 w-5 text-teal-600" /> AI Clinical Assistant (Decision Support)
            </h2>
            <p className="mt-1 text-xs text-navy-500">
              Provider: <strong>{providerStatus?.provider || 'loading...'}</strong> ({providerStatus?.mode || 'grounded'}).
              {providerStatus?.note ? ` ${providerStatus.note}` : ''}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Select patient for AI context"
              value={effectivePatientId}
              onChange={(e) => {
                setSelectedPatientId(e.target.value)
                setSelectedQueryId('')
                setChatTurns([])
              }}
              className="rounded-lg border border-navy-200 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Select patient...</option>
              {patients.map((p) => (
                <option key={p.patient_id} value={p.patient_id}>
                  {p.full_name || 'Patient'}
                </option>
              ))}
              {patients.length === 0 &&
                Array.from(new Map(queries.map((q) => [q.patient_id, q])).values()).map((q) => (
                  <option key={q.patient_id} value={q.patient_id}>
                    {q.patient_name || 'Patient'} (via query)
                  </option>
                ))}
            </select>
            <select
              aria-label="Select patient query"
              value={effectiveQueryId}
              onChange={(e) => setSelectedQueryId(e.target.value)}
              className="rounded-lg border border-navy-200 bg-white px-2.5 py-1.5 text-xs"
            >
              <option value="">Select query...</option>
              {patientQueries.map((q) => (
                <option key={q.id} value={q.id}>
                  {q.title}
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={!effectiveQueryId || analyzeMutation.isPending}
              onClick={() => analyzeMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
            >
              {analyzeMutation.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              Analyze Query
            </button>
            <button
              type="button"
              disabled={!effectivePatientId || draftRxMutation.isPending}
              onClick={() => draftRxMutation.mutate()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50 cursor-pointer"
            >
              <FilePlus2 className="h-3.5 w-3.5" /> Create AI Draft Rx
            </button>
          </div>
        </div>

        {feedback && (
          <p role={feedback.type === 'err' ? 'alert' : 'status'} className={`mt-3 text-xs font-semibold ${feedback.type === 'err' ? 'text-rose-700' : 'text-teal-700'}`}>
            {feedback.text}
          </p>
        )}

        {latestAnalysis && (
          <div className="mt-4 grid gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-navy-100 bg-surface-50 p-4 text-xs space-y-2">
              <p className="font-bold uppercase text-navy-700">1. Patient-Reported Information</p>
              <p><strong>Complaint:</strong> {latestAnalysis.analysis.patient_reported.complaint_title}</p>
              <p><strong>Verbatim:</strong> {latestAnalysis.analysis.patient_reported.verbatim_description || 'N/A'}</p>
              <p><strong>Symptoms:</strong> {(latestAnalysis.analysis.patient_reported.symptoms_detected || []).join(', ') || 'None matched'}</p>
              <p><strong>Duration:</strong> {(latestAnalysis.analysis.patient_reported.durations_detected || []).join(', ') || 'Not specified'}</p>
              <p><strong>Negations Preserved:</strong> {(latestAnalysis.analysis.patient_reported.negations_preserved || []).join('; ') || 'None'}</p>
            </div>
            <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 text-xs space-y-2">
              <p className="font-bold uppercase text-amber-900">2. Missing / Uncertain &amp; Lab OCR Status</p>
              <p><strong>OCR Status:</strong> {latestAnalysis.analysis.extracted_document_info.ocr_status} ({latestAnalysis.analysis.extracted_document_info.patient_records_count} consented records)</p>
              <p className="text-[11px] text-amber-900">{latestAnalysis.analysis.extracted_document_info.ocr_note}</p>
              <ul className="list-disc pl-4 space-y-0.5 text-amber-950">
                {latestAnalysis.analysis.missing_or_uncertain_info.map((m, i) => (
                  <li key={i}>{m}</li>
                ))}
              </ul>
            </div>
            <div className="rounded-xl border border-teal-200 bg-teal-50/40 p-4 text-xs space-y-2 md:col-span-2">
              <p className="font-bold uppercase text-teal-900">3. AI-Generated Clinical Interpretation (Not a Diagnosis)</p>
              <p>{latestAnalysis.analysis.ai_interpretation.structured_summary}</p>
              {latestAnalysis.analysis.ai_interpretation.llm_narrative && (
                <p className="whitespace-pre-wrap rounded bg-white p-2.5 text-navy-900">
                  {latestAnalysis.analysis.ai_interpretation.llm_narrative}
                </p>
              )}
              {latestAnalysis.analysis.ai_interpretation.red_flags.length > 0 && (
                <div className="rounded bg-rose-50 border border-rose-200 p-2.5 text-rose-800">
                  <p className="flex items-center gap-1 font-bold"><AlertTriangle className="h-3.5 w-3.5" /> Red Flags</p>
                  <ul className="list-disc pl-4 mt-1">
                    {latestAnalysis.analysis.ai_interpretation.red_flags.map((rf, i) => <li key={i}>{rf}</li>)}
                  </ul>
                </div>
              )}
              <p><strong>Suggested Follow-Up Questions:</strong> {latestAnalysis.analysis.ai_interpretation.follow_up_questions.join(' | ')}</p>
              <p><strong>Draft Care Plan (Review Only):</strong> {latestAnalysis.analysis.ai_interpretation.draft_care_plan}</p>
              <p className="text-[11px] italic text-navy-600">{latestAnalysis.disclaimer}</p>
            </div>
          </div>
        )}
      </div>

      {/* Contextual Doctor Clinical Chat */}
      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <h3 className="text-sm font-bold text-navy-900">Contextual Doctor Chat (Scoped to Selected Patient)</h3>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {['Summarize this patient complaint', 'What information is missing?', 'Check red flags', 'Summarize uploaded lab reports', 'Prepare draft care plan'].map((prompt) => (
            <button
              key={prompt}
              type="button"
              disabled={!effectivePatientId || chatMutation.isPending}
              onClick={() => {
                setChatTurns((prev) => [...prev, { role: 'doctor', text: prompt }])
                chatMutation.mutate(prompt)
              }}
              className="rounded-full border border-navy-200 bg-surface-50 px-2.5 py-1 text-[11px] font-medium text-navy-700 hover:bg-teal-50 cursor-pointer"
            >
              {prompt}
            </button>
          ))}
        </div>

        <div className="mt-4 max-h-72 space-y-3 overflow-y-auto rounded-xl border border-navy-100 bg-surface-50 p-3">
          {chatTurns.length === 0 ? (
            <p className="text-xs text-navy-500">Select an authorized patient above and ask a contextual clinical question.</p>
          ) : (
            chatTurns.map((t, idx) => (
              <div
                key={idx}
                className={`rounded-lg p-3 text-xs whitespace-pre-wrap ${
                  t.role === 'doctor' ? 'ml-auto max-w-[80%] bg-navy-900 text-white' : 'mr-auto max-w-[90%] border border-navy-200 bg-white text-navy-900'
                }`}
              >
                <p>{t.text}</p>
                {t.provider && <p className="mt-1 text-[10px] opacity-70">AI Suggestion via {t.provider}</p>}
              </div>
            ))
          )}
        </div>

        <form onSubmit={handleSendChat} className="mt-3 flex gap-2">
          <input
            type="text"
            value={chatInput}
            onChange={(e) => setChatInput(e.target.value)}
            placeholder={effectivePatientId ? 'Ask about this patient context...' : 'Select a patient first...'}
            disabled={!effectivePatientId}
            className="flex-1 rounded-lg border border-navy-200 px-3 py-2 text-xs"
          />
          <button
            type="submit"
            disabled={!effectivePatientId || !chatInput.trim() || chatMutation.isPending}
            className="inline-flex items-center gap-1 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
          >
            <Send className="h-3.5 w-3.5" /> Ask AI
          </button>
        </form>
      </div>
    </div>
  )
}
