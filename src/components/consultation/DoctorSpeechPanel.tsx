import { useEffect, useRef, useState } from 'react'
import { Languages, Mic, MicOff, Send } from 'lucide-react'
import { apiRequest } from '../../services/apiClient'
import type { TranslationResult } from '../../types/telehealth'

interface DoctorSpeechPanelProps {
  consultationId: string
  patientLanguage: string
  onMessageSent?: () => void
}

interface SpeechRecognitionInstance {
  continuous: boolean
  interimResults: boolean
  lang: string
  onresult: ((event: SpeechRecognitionEventLike) => void) | null
  onerror: ((event: { error: string }) => void) | null
  onend: (() => void) | null
  start: () => void
  stop: () => void
}

interface SpeechRecognitionEventLike {
  results: ArrayLike<{
    isFinal: boolean
    0: { transcript: string }
  }>
}

export function DoctorSpeechPanel({
  consultationId,
  patientLanguage,
  onMessageSent,
}: DoctorSpeechPanelProps) {
  const [listening, setListening] = useState(false)
  const [speechLocale, setSpeechLocale] = useState('en-IN')
  const [originalText, setOriginalText] = useState('')
  const [interimText, setInterimText] = useState('')
  const [translation, setTranslation] = useState<TranslationResult | null>(null)
  const [translating, setTranslating] = useState(false)
  const [sending, setSending] = useState(false)
  const [sttError, setSttError] = useState<string | null>(null)
  const recognitionRef = useRef<SpeechRecognitionInstance | null>(null)

  const speechCtor =
    typeof window !== 'undefined'
      ? (window as unknown as Record<string, unknown>).SpeechRecognition ||
        (window as unknown as Record<string, unknown>).webkitSpeechRecognition
      : null
  const sttSupported = Boolean(speechCtor)

  useEffect(() => {
    return () => {
      recognitionRef.current?.stop()
    }
  }, [])

  function toggleListening() {
    if (listening) {
      recognitionRef.current?.stop()
      setListening(false)
      setInterimText('')
      return
    }
    if (!speechCtor) {
      setSttError('Live Web Speech API is unavailable in this browser. Type your clinical instructions below.')
      return
    }
    setSttError(null)
    const Ctor = speechCtor as new () => SpeechRecognitionInstance
    const rec = new Ctor()
    rec.continuous = true
    rec.interimResults = true
    rec.lang = speechLocale

    rec.onresult = (event) => {
      let finals = ''
      let interim = ''
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i]
        if (res.isFinal) {
          finals += `${res[0].transcript} `
        } else {
          interim += res[0].transcript
        }
      }
      if (finals.trim()) {
        setOriginalText((prev) => `${prev ? `${prev.trim()} ` : ''}${finals.trim()}`)
      }
      setInterimText(interim)
    }

    rec.onerror = (evt) => {
      setSttError(`Speech recognition notice: ${evt.error}`)
      setListening(false)
    }

    rec.onend = () => {
      setListening(false)
      setInterimText('')
    }

    recognitionRef.current = rec
    rec.start()
    setListening(true)
  }

  async function handlePreviewTranslation() {
    if (!originalText.trim()) return
    setTranslating(true)
    try {
      const res = await apiRequest<TranslationResult>('/api/speech/translate', {
        method: 'POST',
        body: JSON.stringify({
          text: originalText.trim(),
          source_language: 'en',
          target_language: patientLanguage || 'en',
        }),
      })
      setTranslation(res)
    } catch (err) {
      setSttError(err instanceof Error ? err.message : 'Translation request failed.')
    } finally {
      setTranslating(false)
    }
  }

  async function handleSendToPatient(e: React.FormEvent) {
    e.preventDefault()
    if (!originalText.trim()) return
    setSending(true)
    try {
      await apiRequest(`/api/consultations/${consultationId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          source_type: listening || interimText ? 'doctor_speech' : 'doctor_text',
          original_text: originalText.trim(),
          original_language: speechLocale.split('-')[0] || 'en',
          target_language: patientLanguage || 'en',
          is_confirmed: true,
        }),
      })
      setOriginalText('')
      setInterimText('')
      setTranslation(null)
      onMessageSent?.()
    } catch (err) {
      setSttError(err instanceof Error ? err.message : 'Failed to send doctor response.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="rounded-xl border border-navy-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-100 pb-3">
        <div>
          <h3 className="text-sm font-semibold text-navy-900">
            Doctor Voice &rarr; Patient Translation ({patientLanguage.toUpperCase()})
          </h3>
          <p className="text-xs text-navy-500">
            Speak or type instructions, review the translation, then send to the patient portal.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Doctor spoken language"
            value={speechLocale}
            onChange={(e) => setSpeechLocale(e.target.value)}
            className="rounded-lg border border-navy-200 bg-white px-2.5 py-1.5 text-xs text-navy-800"
          >
            <option value="en-IN">English (IN)</option>
            <option value="hi-IN">Hindi (IN)</option>
            <option value="mr-IN">Marathi (IN)</option>
            <option value="ta-IN">Tamil (IN)</option>
            <option value="te-IN">Telugu (IN)</option>
            <option value="bn-IN">Bengali (IN)</option>
            <option value="gu-IN">Gujarati (IN)</option>
          </select>
          <button
            type="button"
            onClick={toggleListening}
            disabled={!sttSupported}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              listening
                ? 'bg-rose-600 text-white hover:bg-rose-700'
                : 'border border-navy-200 bg-surface-50 text-navy-800 hover:bg-navy-50 disabled:opacity-50'
            }`}
          >
            {listening ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
            {listening ? 'Stop Mic STT' : sttSupported ? 'Start Live STT' : 'Browser STT Unavailable'}
          </button>
        </div>
      </div>

      {interimText && (
        <p className="mt-2 rounded bg-surface-50 px-2.5 py-1.5 text-xs italic text-navy-600">
          Listening: {interimText}
        </p>
      )}

      <form onSubmit={(e) => void handleSendToPatient(e)} className="mt-3 space-y-2.5">
        <textarea
          rows={3}
          value={originalText}
          onChange={(e) => setOriginalText(e.target.value)}
          placeholder="Doctor clinical instruction (review/edit transcript before sending)..."
          className="w-full rounded-lg border border-navy-200 px-3 py-2 text-sm text-navy-900 focus:border-teal-600 focus:outline-none"
        />

        {translation && (
          <div
            className={`rounded-lg border p-2.5 text-xs ${
              translation.status === 'unavailable'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-teal-200 bg-teal-50/40 text-navy-900'
            }`}
          >
            <span className="font-semibold uppercase">
              Patient Preview ({patientLanguage.toUpperCase()} &bull; {translation.provider}):
            </span>
            <p className="mt-1 text-sm">
              {translation.translated_text || translation.error || 'Translation unavailable.'}
            </p>
          </div>
        )}

        {sttError && <p className="text-xs text-rose-600">{sttError}</p>}

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={translating || !originalText.trim()}
            onClick={() => void handlePreviewTranslation()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-navy-200 bg-white px-3 py-1.5 text-xs font-medium text-navy-800 hover:bg-surface-50 disabled:opacity-50"
          >
            <Languages className="h-3.5 w-3.5" />
            {translating ? 'Translating...' : `Preview ${patientLanguage.toUpperCase()}`}
          </button>

          <button
            type="submit"
            disabled={sending || !originalText.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            {sending ? 'Sending...' : 'Send Captions & Speech'}
          </button>
        </div>
      </form>
    </div>
  )
}
