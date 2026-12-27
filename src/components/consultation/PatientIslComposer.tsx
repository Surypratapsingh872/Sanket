import { useEffect, useRef, useState } from 'react'
import { AlertTriangle, CheckCircle2, Hand, Loader2, Send, Sparkles } from 'lucide-react'
import { apiRequest, buildWsUrl, getAccessToken } from '../../services/apiClient'
import type { IslModelStatus, IslPredictionResult } from '../../types/telehealth'

interface PatientIslComposerProps {
  consultationId: string
  preferredLanguage: string
  localStream: MediaStream | null
  islEnabled: boolean
  onToggleIsl: (next: boolean) => void
  onMessageSent?: () => void
}

const SUPPORTED_LANG_LABELS: Record<string, string> = {
  en: 'English',
  hi: 'Hindi',
  mr: 'Marathi',
  ta: 'Tamil',
  te: 'Telugu',
  bn: 'Bengali',
  gu: 'Gujarati',
}

export function PatientIslComposer({
  consultationId,
  preferredLanguage,
  localStream,
  islEnabled,
  onToggleIsl,
  onMessageSent,
}: PatientIslComposerProps) {
  const [modelStatus, setModelStatus] = useState<IslModelStatus | null>(null)
  const [prediction, setPrediction] = useState<IslPredictionResult | null>(null)
  const [bufferInfo, setBufferInfo] = useState<{ frames: number; hands: number; target: number }>({
    frames: 0,
    hands: 0,
    target: 32,
  })
  const [draftText, setDraftText] = useState('')
  const [language, setLanguage] = useState(preferredLanguage || 'en')
  const [modelProvider, setModelProvider] = useState<'islim' | 'isign' | 'dual'>('islim')
  const modelProviderRef = useRef<'islim' | 'isign' | 'dual'>('islim')
  const [sending, setSending] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [wsConnected, setWsConnected] = useState(false)

  const wsRef = useRef<WebSocket | null>(null)
  const captureTimerRef = useRef<number | null>(null)
  const hiddenVideoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)

  useEffect(() => {
    modelProviderRef.current = modelProvider
  }, [modelProvider])

  useEffect(() => {
    apiRequest<IslModelStatus>('/api/isl/status?preload=true')
      .then(setModelStatus)
      .catch(() => {})
  }, [])

  useEffect(() => {
    if (!islEnabled || !localStream || !consultationId) {
      if (captureTimerRef.current) window.clearInterval(captureTimerRef.current)
      if (wsRef.current) {
        wsRef.current.close()
        wsRef.current = null
      }
      return
    }

    let cancelled = false
    const video = document.createElement('video')
    video.muted = true
    video.playsInline = true
    video.srcObject = localStream
    hiddenVideoRef.current = video
    void video.play().catch(() => {})

    const canvas = document.createElement('canvas')
    canvas.width = 480
    canvas.height = 360
    canvasRef.current = canvas
    const ctx = canvas.getContext('2d')

    async function openSocket() {
      try {
        const token = await getAccessToken()
        if (cancelled) return
        const ws = new WebSocket(buildWsUrl(`/ws/isl/${consultationId}?model_provider=${modelProviderRef.current}`, token))
        ws.binaryType = 'arraybuffer'
        wsRef.current = ws

        ws.onopen = () => {
          setWsConnected(true)
          setError(null)
        }
        ws.onmessage = (evt) => {
          try {
            const msg = JSON.parse(String(evt.data)) as Record<string, unknown>
            if (msg.type === 'isl.ready' && msg.model_status) {
              setModelStatus(msg.model_status as IslModelStatus)
            } else if (msg.type === 'isl.buffer') {
              setBufferInfo({
                frames: Number(msg.frames_buffered || 0),
                hands: Number(msg.hand_frames_count || 0),
                target: Number(msg.window_target || 32),
              })
            } else if (msg.type === 'isl.prediction') {
              const pred = msg as unknown as IslPredictionResult
              setPrediction(pred)
              if ((pred.status === 'predicted' || pred.status === 'low_confidence') && pred.text && !pred.is_duplicate) {
                setDraftText((prev) => (prev.trim() ? prev : pred.text || ''))
              }
            }
          } catch {
            // ignore non-JSON frame errors
          }
        }
        ws.onerror = () => setError('ISLiM recognition WebSocket error.')
        ws.onclose = () => setWsConnected(false)

        captureTimerRef.current = window.setInterval(() => {
          if (!wsRef.current || wsRef.current.readyState !== WebSocket.OPEN) return
          if (!ctx || video.readyState < 2) return
          ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
          canvas.toBlob(
            (blob) => {
              if (blob && wsRef.current?.readyState === WebSocket.OPEN) {
                void blob.arrayBuffer().then((buf) => wsRef.current?.send(buf))
              }
            },
            'image/jpeg',
            0.7,
          )
        }, 250)
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Unable to start ISLiM stream.')
      }
    }

    void openSocket()

    return () => {
      cancelled = true
      if (captureTimerRef.current) window.clearInterval(captureTimerRef.current)
      if (wsRef.current) {
        wsRef.current.close()
        wsRef.current = null
      }
      if (hiddenVideoRef.current) {
        hiddenVideoRef.current.srcObject = null
      }
      setWsConnected(false)
    }
  }, [islEnabled, localStream, consultationId])

  function handleFlushPrediction() {
    if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({ type: 'flush', emit_live_preview: true }))
    }
  }

  async function handleConfirmSend(e: React.FormEvent) {
    e.preventDefault()
    if (!draftText.trim()) return
    setSending(true)
    setError(null)
    try {
      await apiRequest(`/api/consultations/${consultationId}/messages`, {
        method: 'POST',
        body: JSON.stringify({
          source_type: prediction?.text ? 'isl_confirmed' : 'patient_text',
          original_text: draftText.trim(),
          original_language: language,
          target_language: 'en',
          raw_prediction:
            prediction?.gloss_tokens?.length
              ? prediction.gloss_tokens.join(' ')
              : prediction?.raw_text || null,
          confidence_score: prediction?.confidence_score ?? null,
          uncertainty_note: prediction?.uncertainty_note || null,
          is_confirmed: true,
        }),
      })
      setDraftText('')
      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({ type: 'clear' }))
      }
      onMessageSent?.()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to send confirmed message.')
    } finally {
      setSending(false)
    }
  }

  return (
    <div className="rounded-xl border border-navy-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-navy-100 pb-3">
        <div>
          <h3 className="flex items-center gap-2 text-sm font-semibold text-navy-900">
            <Hand className="h-4 w-4 text-teal-600" />
            Patient ISL Recognition &amp; Clinical Confirmation
          </h3>
          <p className="text-xs text-navy-500">
            {modelStatus?.loaded
              ? `ISLiM Model Loaded (Epoch ${modelStatus.checkpoint_epoch ?? '?'}, 94 landmarks) · Engine: ${modelProvider.toUpperCase()}${
                  modelStatus.isign?.cached ? ' + iSign PoseT5 (60.8M)' : ''
                }`
              : modelStatus?.error || 'Checking ISLiM checkpoint status...'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="ISL recognition engine"
            value={modelProvider}
            onChange={(e) => {
              const next = e.target.value as 'islim' | 'isign' | 'dual'
              setModelProvider(next)
              if (wsRef.current?.readyState === WebSocket.OPEN) {
                wsRef.current.send(JSON.stringify({ type: 'set_model_provider', model_provider: next }))
              }
            }}
            className="rounded-lg border border-navy-200 bg-white px-2.5 py-1.5 text-xs font-medium text-navy-800"
          >
            <option value="islim">Engine: ISLiM (94 lm)</option>
            <option value="isign">Engine: iSign PoseT5 (18.8k)</option>
            <option value="dual">Engine: Dual Compare</option>
          </select>

          <button
            type="button"
            onClick={() => onToggleIsl(!islEnabled)}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              islEnabled
                ? 'bg-teal-600 text-white hover:bg-teal-700'
                : 'border border-navy-200 bg-surface-50 text-navy-800 hover:bg-navy-50'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {islEnabled ? 'Stop ISL Recognition' : 'Start ISL Recognition'}
          </button>
        </div>
      </div>

      {islEnabled && (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-50 px-3 py-2 text-xs text-navy-700">
          <span>
            Status: <strong>{islEnabled && wsConnected ? 'Streaming Live Frames' : 'Connecting...'}</strong> | Buffer:{' '}
            {bufferInfo.frames}/{bufferInfo.target} frames ({bufferInfo.hands} with hands)
          </span>
          <button
            type="button"
            onClick={handleFlushPrediction}
            className="rounded-md border border-teal-300 bg-white px-2 py-1 font-medium text-teal-700 hover:bg-teal-50"
          >
            Decode Current Buffer
          </button>
        </div>
      )}

      {prediction && (
        <div
          className={`mt-3 rounded-lg border p-3 text-xs ${
            prediction.status === 'predicted'
              ? 'border-teal-200 bg-teal-50/50 text-navy-900'
              : prediction.status === 'low_confidence' || prediction.status === 'insufficient_frames'
                ? 'border-amber-200 bg-amber-50 text-amber-900'
                : 'border-navy-200 bg-surface-50 text-navy-700'
          }`}
        >
          <div className="flex items-center justify-between font-semibold">
            <span>
              Recognition State: {prediction.status.replace(/_/g, ' ')}
              {prediction.model_provider ? ` · Engine: ${prediction.model_provider}` : ''}
            </span>
            {prediction.confidence_score !== null && (
              <span>Score: {(prediction.confidence_score * 100).toFixed(1)}%</span>
            )}
          </div>
          {prediction.gloss_tokens && prediction.gloss_tokens.length > 0 && (
            <p className="mt-1 text-[11px] font-semibold text-teal-800">
              Recognized Gloss Tokens: {prediction.gloss_tokens.join(' ')}
              {prediction.segment_boundary ? ` (${prediction.segment_boundary.replace(/_/g, ' ')})` : ''}
            </p>
          )}
          {prediction.text && (
            <p className="mt-1 font-medium text-navy-900">Raw Model Draft: &ldquo;{prediction.text}&rdquo;</p>
          )}
          {prediction.alternate_predictions &&
            prediction.alternate_predictions.length > 0 &&
            prediction.alternate_predictions[0]?.text && (
              <p className="mt-1 text-[11px] text-indigo-800">
                Alternate ({prediction.alternate_predictions[0].model_provider || 'iSign'}): &ldquo;
                {prediction.alternate_predictions[0].text}&rdquo;
              </p>
            )}
          {prediction.clinical_analysis && (
            <div className="mt-1.5 flex flex-wrap gap-1">
              {(prediction.clinical_analysis.negations || []).map((n) => (
                <span key={n} className="rounded bg-rose-100 px-1.5 py-0.5 text-[10px] font-bold text-rose-800">
                  Negation preserved: {n}
                </span>
              ))}
              {(prediction.clinical_analysis.durations || []).map((d) => (
                <span key={d} className="rounded bg-navy-100 px-1.5 py-0.5 text-[10px] font-semibold text-navy-800">
                  Duration: {d}
                </span>
              ))}
              {(prediction.clinical_analysis.severity || []).map((s) => (
                <span key={s} className="rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold text-amber-900">
                  Severity: {s}
                </span>
              ))}
            </div>
          )}
          {(prediction.uncertainty_note || prediction.error) && (
            <p className="mt-1 flex items-start gap-1 text-[11px] opacity-85">
              <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {prediction.error || prediction.uncertainty_note}
            </p>
          )}
        </div>
      )}

      <form onSubmit={(e) => void handleConfirmSend(e)} className="mt-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <label htmlFor="isl-confirm-text" className="text-xs font-semibold text-navy-800">
            Review &amp; Confirm Message Before Sending to Doctor
          </label>
          <select
            aria-label="Message language"
            value={language}
            onChange={(e) => setLanguage(e.target.value)}
            className="rounded-md border border-navy-200 bg-white px-2 py-1 text-xs text-navy-800"
          >
            {Object.entries(SUPPORTED_LANG_LABELS).map(([code, name]) => (
              <option key={code} value={code}>
                {name}
              </option>
            ))}
          </select>
        </div>

        <textarea
          id="isl-confirm-text"
          rows={3}
          value={draftText}
          onChange={(e) => setDraftText(e.target.value)}
          placeholder="Signed ISLiM draft appears here — or type directly. Always verify negation ('no pain' vs 'pain'), severity, and duration."
          className="w-full rounded-lg border border-navy-200 bg-white px-3 py-2 text-sm text-navy-900 focus:border-teal-600 focus:outline-none"
        />

        {error && <p className="text-xs text-rose-600">{error}</p>}

        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="flex items-center gap-1 text-[11px] text-navy-500">
            <CheckCircle2 className="h-3.5 w-3.5 text-teal-600" />
            Nothing is recorded clinically until you click Confirm &amp; Send.
          </span>
          <button
            type="submit"
            disabled={sending || !draftText.trim()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-navy-900 px-3.5 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
          >
            {sending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
            Confirm &amp; Send to Doctor
          </button>
        </div>
      </form>
    </div>
  )
}
