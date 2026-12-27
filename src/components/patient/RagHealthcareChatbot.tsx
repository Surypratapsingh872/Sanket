import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, BookOpen, Bot, Loader2, Mic, MicOff, Send, ShieldAlert, Trash2, Upload } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { apiRequest, classifyApiErrorMessage } from '../../services/apiClient'
import type { RagChatMessage, RagCitation, RagConversation, RagDocumentItem } from '../../types/telehealth'

const STARTER_PROMPTS = [
  'When should I see a doctor for a fever?',
  'Cold, cough, and sore throat self-care tips',
  'Headache warning signs and migraine relief',
  'How do I check blood pressure accurately at home?',
  'How to prepare for an accessible ISL video consultation',
]

interface BrowserSpeechRec {
  lang: string
  interimResults: boolean
  onresult: ((evt: { results: ArrayLike<ArrayLike<{ transcript: string }>> }) => void) | null
  onerror: (() => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

export function RagHealthcareChatbot() {
  const { profile } = useAuth()
  const queryClient = useQueryClient()
  const [activeConvId, setActiveConvId] = useState<string | null>(null)
  const [input, setInput] = useState('')
  const [language, setLanguage] = useState(profile?.preferred_language || 'en')
  const [error, setError] = useState<string | null>(null)
  const [listening, setListening] = useState(false)
  const [docTitle, setDocTitle] = useState('')
  const [docFile, setDocFile] = useState<File | null>(null)
  const [docNotice, setDocNotice] = useState<string | null>(null)
  const bottomRef = useRef<HTMLDivElement | null>(null)
  const recRef = useRef<BrowserSpeechRec | null>(null)

  const speechCtor =
    typeof window !== 'undefined'
      ? (window as unknown as Record<string, unknown>).SpeechRecognition ||
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition
      : null

  const { data: conversations = [] } = useQuery<RagConversation[]>({
    queryKey: ['rag-conversations'],
    queryFn: () => apiRequest<RagConversation[]>('/api/rag/conversations'),
  })

  const { data: kbDocs = [] } = useQuery<RagDocumentItem[]>({
    queryKey: ['rag-documents'],
    queryFn: () => apiRequest<RagDocumentItem[]>('/api/rag/documents'),
  })

  const uploadDocMutation = useMutation({
    mutationFn: async () => {
      if (!docTitle.trim() || !docFile) {
        throw new Error('Provide a document title and choose a .md, .txt, or .pdf guide.')
      }
      const form = new FormData()
      form.append('title', docTitle.trim())
      form.append('category', 'uploaded_guide')
      form.append('language', language)
      form.append('file', docFile)
      return apiRequest<{ title: string; chunk_count: number; duplicate: boolean }>('/api/rag/documents', {
        method: 'POST',
        body: form,
      })
    },
    onSuccess: async (res) => {
      setDocTitle('')
      setDocFile(null)
      setError(null)
      setDocNotice(
        res.duplicate
          ? `Already indexed: "${res.title}" (${res.chunk_count} chunks).`
          : `Indexed "${res.title}" (${res.chunk_count} chunks).`,
      )
      await queryClient.invalidateQueries({ queryKey: ['rag-documents'] })
    },
    onError: (err) => {
      setDocNotice(null)
      setError(classifyApiErrorMessage(err, 'Unable to index uploaded document.'))
    },
  })

  const { data: messages = [] } = useQuery<RagChatMessage[]>({
    queryKey: ['rag-messages', activeConvId],
    enabled: Boolean(activeConvId),
    queryFn: () =>
      apiRequest<RagChatMessage[]>(`/api/rag/conversations/${activeConvId}/messages`),
  })

  const sendMutation = useMutation({
    mutationFn: async (text: string) =>
      apiRequest<{ conversation_id: string }>('/api/rag/chat', {
        method: 'POST',
        body: JSON.stringify({
          conversation_id: activeConvId,
          message: text,
          language,
        }),
      }),
    onSuccess: async (res) => {
      setActiveConvId(res.conversation_id)
      setInput('')
      setError(null)
      await queryClient.invalidateQueries({ queryKey: ['rag-conversations'] })
      await queryClient.invalidateQueries({ queryKey: ['rag-messages', res.conversation_id] })
    },
    onError: (err) => {
      setError(err instanceof Error ? err.message : 'Unable to query health assistant.')
    },
  })

  const clearMutation = useMutation({
    mutationFn: async (id: string) =>
      apiRequest(`/api/rag/conversations/${id}`, { method: 'DELETE' }),
    onSuccess: async (_, deletedId) => {
      if (activeConvId === deletedId) setActiveConvId(null)
      queryClient.removeQueries({ queryKey: ['rag-messages', deletedId] })
      await queryClient.invalidateQueries({ queryKey: ['rag-conversations'] })
    },
  })

  useEffect(() => {
    if (typeof bottomRef.current?.scrollIntoView === 'function') {
      bottomRef.current.scrollIntoView({ behavior: 'smooth' })
    }
  }, [messages.length, sendMutation.isPending])

  useEffect(() => {
    return () => recRef.current?.stop()
  }, [])

  function handleVoiceToggle() {
    if (listening) {
      recRef.current?.stop()
      setListening(false)
      return
    }
    if (!speechCtor) return
    const Ctor = speechCtor as new () => BrowserSpeechRec
    const rec = new Ctor()
    rec.lang = language === 'hi' ? 'hi-IN' : language === 'mr' ? 'mr-IN' : 'en-IN'
    rec.interimResults = false
    rec.onresult = (evt) => {
      const spoken = evt.results?.[0]?.[0]?.transcript || ''
      if (spoken.trim()) {
        setInput((prev) => (prev ? `${prev.trim()} ${spoken.trim()}` : spoken.trim()))
      }
    }
    rec.onerror = () => setListening(false)
    rec.onend = () => setListening(false)
    recRef.current = rec
    rec.start()
    setListening(true)
  }

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!input.trim() || sendMutation.isPending) return
    sendMutation.mutate(input.trim())
  }

  return (
    <div className="grid gap-4 lg:grid-cols-4">
      <aside className="rounded-xl border border-navy-200 bg-white p-4 lg:col-span-1">
        <div className="flex items-center justify-between border-b border-navy-100 pb-2">
          <h3 className="text-xs font-bold uppercase tracking-wide text-navy-700">History</h3>
          <button
            type="button"
            onClick={() => setActiveConvId(null)}
            className="text-xs font-semibold text-teal-700 hover:underline cursor-pointer"
          >
            + New Topic
          </button>
        </div>
        <div className="mt-3 space-y-2">
          {conversations.length === 0 ? (
            <p className="text-xs text-navy-500">No saved conversations.</p>
          ) : (
            conversations.map((c) => (
              <div
                key={c.id}
                className={`flex items-center justify-between rounded-lg border p-2 text-xs ${
                  activeConvId === c.id
                    ? 'border-teal-500 bg-teal-50/40 font-semibold text-navy-900'
                    : 'border-navy-100 bg-surface-50 text-navy-700'
                }`}
              >
                <button
                  type="button"
                  onClick={() => setActiveConvId(c.id)}
                  className="truncate pr-2 text-left cursor-pointer"
                >
                  {c.title}
                </button>
                <button
                  type="button"
                  aria-label="Clear conversation"
                  onClick={() => clearMutation.mutate(c.id)}
                  className="text-navy-400 hover:text-rose-600 cursor-pointer"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>

        <details className="mt-4 border-t border-navy-100 pt-3">
          <summary className="flex cursor-pointer items-center gap-1.5 text-xs font-bold text-navy-700 select-none">
            <Upload className="h-3.5 w-3.5 text-teal-600" />
            Index Clinical Guide ({kbDocs.length})
          </summary>
          <div className="mt-2.5 space-y-2 text-xs">
            <input
              type="text"
              value={docTitle}
              onChange={(e) => setDocTitle(e.target.value)}
              placeholder="Document title..."
              className="w-full rounded border border-navy-200 px-2.5 py-1.5 text-xs"
            />
            <input
              type="file"
              accept=".md,.txt,.pdf,text/markdown,text/plain,application/pdf"
              onChange={(e) => setDocFile(e.target.files?.[0] || null)}
              className="w-full text-[11px]"
            />
            <button
              type="button"
              disabled={uploadDocMutation.isPending}
              onClick={() => uploadDocMutation.mutate()}
              className="w-full rounded-lg bg-navy-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50 cursor-pointer"
            >
              {uploadDocMutation.isPending ? 'Extracting & Embedding...' : 'Extract & Index Document'}
            </button>
            {docNotice && <p className="text-[11px] font-semibold text-teal-700">{docNotice}</p>}
          </div>
        </details>
      </aside>

      <div className="flex flex-col rounded-xl border border-navy-200 bg-white p-5 lg:col-span-3">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-100 pb-3">
          <div>
            <h2 className="flex items-center gap-2 text-base font-bold text-navy-900">
              <Bot className="h-5 w-5 text-teal-600" />
              Verified Healthcare Guidance Assistant (RAG)
            </h2>
            <p className="text-xs text-navy-500">
              Retrieves approved public health guidance with exact citations. Does not diagnose or prescribe.
            </p>
          </div>
          <select
            aria-label="Assistant language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-lg border border-navy-200 px-2.5 py-1.5 text-xs text-navy-800"
          >
            <option value="en">English</option>
            <option value="hi">Hindi</option>
            <option value="mr">Marathi</option>
            <option value="ta">Tamil</option>
            <option value="te">Telugu</option>
            <option value="bn">Bengali</option>
          </select>
        </div>

        <div className="my-4 min-h-72 max-h-96 flex-1 space-y-3 overflow-y-auto pr-1">
          {messages.length === 0 ? (
            <div className="space-y-3 rounded-xl border border-navy-100 bg-surface-50 p-4 text-xs text-navy-700">
              <p className="font-semibold text-navy-900">
                Ask a healthcare question or pick a verified clinic topic below:
              </p>
              <div className="flex flex-wrap gap-2">
                {STARTER_PROMPTS.map((q) => (
                  <button
                    key={q}
                    type="button"
                    disabled={sendMutation.isPending}
                    onClick={() => sendMutation.mutate(q)}
                    className="rounded-lg border border-teal-200 bg-white px-2.5 py-1.5 text-left text-xs font-medium text-teal-800 hover:bg-teal-50 disabled:opacity-50 cursor-pointer"
                  >
                    {q}
                  </button>
                ))}
              </div>
            </div>
          ) : (
            messages.map((m) => (
              <div
                key={m.id}
                className={`rounded-xl border p-3.5 text-sm ${
                  m.role === 'user'
                    ? 'ml-8 border-navy-200 bg-navy-900 text-white'
                    : m.safety_flag === 'emergency'
                      ? 'mr-8 border-rose-300 bg-rose-50 text-rose-950'
                      : 'mr-8 border-navy-100 bg-surface-50 text-navy-900'
                }`}
              >
                {m.safety_flag === 'emergency' && (
                  <p className="mb-1.5 flex items-center gap-1 text-xs font-bold uppercase text-rose-700">
                    <ShieldAlert className="h-4 w-4" /> Emergency Safety Warning
                  </p>
                )}
                {m.safety_flag === 'insufficient_evidence' && (
                  <p className="mb-1.5 flex items-center gap-1 text-xs font-semibold text-amber-800">
                    <AlertTriangle className="h-4 w-4" /> Unverified Topic &mdash; Clinician Consult Recommended
                  </p>
                )}
                <p className="whitespace-pre-line text-sm leading-relaxed">{m.content}</p>

                {m.citations && m.citations.length > 0 && (
                  <div className="mt-3 space-y-1.5 border-t border-navy-200/70 pt-2">
                    <span className="flex items-center gap-1 text-[11px] font-semibold text-teal-800">
                      <BookOpen className="h-3.5 w-3.5" /> Retrieved Sources
                    </span>
                    {m.citations.map((c: RagCitation) => (
                      <div key={c.chunk_id} className="rounded bg-white p-2 text-[11px] text-navy-700">
                        <span className="font-semibold">{c.title}</span> &bull; {c.source_name} (Match:{' '}
                        {(c.score * 100).toFixed(0)}%)
                      </div>
                    ))}
                  </div>
                )}
              </div>
            ))
          )}

          {sendMutation.isPending && (
            <div className="mr-8 flex items-center gap-2 rounded-xl border border-navy-100 bg-surface-50 p-3 text-xs text-navy-600">
              <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
              Searching verified clinic knowledge base...
            </div>
          )}
          <div ref={bottomRef} />
        </div>

        {error && (
          <div role="alert" className="mb-2 flex items-center gap-1.5 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {error}
          </div>
        )}

        <form onSubmit={handleSubmit} className="flex gap-2">
          {Boolean(speechCtor) && (
            <button
              type="button"
              onClick={handleVoiceToggle}
              aria-label={listening ? 'Stop voice input' : 'Start voice input'}
              className={`inline-flex items-center justify-center rounded-lg border px-3 py-2 text-xs font-semibold cursor-pointer ${
                listening
                  ? 'border-rose-300 bg-rose-600 text-white'
                  : 'border-navy-200 bg-surface-50 text-navy-700 hover:bg-navy-50'
              }`}
            >
              {listening ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
            </button>
          )}
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask about fever, cough, headache, blood pressure, or telehealth prep..."
            className="flex-1 rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900 focus:border-teal-600 focus:outline-none"
          />
          <button
            type="submit"
            disabled={sendMutation.isPending || !input.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
          >
            {sendMutation.isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Ask
          </button>
        </form>
      </div>
    </div>
  )
}
