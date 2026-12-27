import { useCallback, useEffect, useRef, useState } from 'react'
import { buildWsUrl, getAccessToken } from '../services/apiClient'
import type { LandmarkExtractionSnapshot } from '../types'
import type { IslModelStatus, IslPredictionResult } from '../types/telehealth'

export type PreflightRecognitionState =
  | 'disabled'
  | 'connecting'
  | 'initializing'
  | 'waiting_for_hands'
  | 'collecting_frames'
  | 'processing_sequence'
  | 'sign_detected'
  | 'low_confidence'
  | 'no_recognized_sign'
  | 'model_unavailable'
  | 'backend_unavailable'
  | 'error'

export interface RecognizedPhraseEntry {
  id: string
  text: string
  status: string
  confidenceScore: number | null
  avgLogprob: number | null
  inferenceMs: number
  uncertaintyNote: string | null
  timestampIso: string
}

interface UseIslRecognitionOptions {
  enabled: boolean
  isCameraActive: boolean
  latestSnapshot: LandmarkExtractionSnapshot | null
  consultationId?: string | null
}

export function useIslRecognition({
  enabled,
  isCameraActive,
  latestSnapshot,
  consultationId = null,
}: UseIslRecognitionOptions) {
  const [recognitionState, setRecognitionState] =
    useState<PreflightRecognitionState>('disabled')
  const [modelStatus, setModelStatus] = useState<IslModelStatus | null>(null)
  const [framesBuffered, setFramesBuffered] = useState(0)
  const [handFramesCount, setHandFramesCount] = useState(0)
  const [windowTarget, setWindowTarget] = useState(32)
  const [latestPrediction, setLatestPrediction] =
    useState<IslPredictionResult | null>(null)
  const [recognizedHistory, setRecognizedHistory] = useState<RecognizedPhraseEntry[]>([])
  const [lastError, setLastError] = useState<string | null>(null)

  const wsRef = useRef<WebSocket | null>(null)
  const lastSentSeqRef = useRef<string | null>(null)
  const latestSnapshotRef = useRef<LandmarkExtractionSnapshot | null>(null)
  const manualCloseRef = useRef(false)

  useEffect(() => {
    latestSnapshotRef.current = latestSnapshot
  }, [latestSnapshot])

  const disconnect = useCallback(() => {
    manualCloseRef.current = true
    if (wsRef.current) {
      wsRef.current.close()
      wsRef.current = null
    }
    setFramesBuffered(0)
    setHandFramesCount(0)
    setRecognitionState('disabled')
  }, [])

  useEffect(() => {
    let cancelled = false
    manualCloseRef.current = false

    async function connectSocket() {
      let token: string
      try {
        token = await getAccessToken()
      } catch (err) {
        if (!cancelled) {
          setLastError(err instanceof Error ? err.message : 'Authentication expired.')
          setRecognitionState('backend_unavailable')
        }
        return
      }
      if (cancelled) return
      setRecognitionState('connecting')
      setLastError(null)

      const path = consultationId ? `/ws/isl/${consultationId}` : '/ws/isl/preflight'
      const ws = new WebSocket(buildWsUrl(path, token))
      wsRef.current = ws

      ws.onopen = () => {
        if (cancelled) return
        const snap = latestSnapshotRef.current
        if (snap) {
          const key = `${snap.frameSeq ?? ''}-${snap.serverTimestampMs}`
          if (lastSentSeqRef.current !== key) {
            lastSentSeqRef.current = key
            ws.send(
              JSON.stringify({
                type: 'landmarks',
                landmarks: {
                  pose: snap.landmarks.pose,
                  face: snap.landmarks.face,
                  left_hand: snap.landmarks.left_hand,
                  right_hand: snap.landmarks.right_hand,
                },
                emit_live_preview: Boolean(consultationId),
              }),
            )
          }
        }
      }

      ws.onmessage = (evt) => {
        if (typeof evt.data !== 'string') return
        try {
          const msg = JSON.parse(evt.data) as Record<string, unknown>
          if (msg.type === 'isl.ready') {
            const ms = msg.model_status as IslModelStatus | undefined
            if (ms) {
              setModelStatus(ms)
              setWindowTarget(ms.window_frames || 32)
              if (ms.loaded) {
                setRecognitionState('waiting_for_hands')
              } else if (ms.initializing) {
                setRecognitionState('initializing')
              } else {
                setRecognitionState('model_unavailable')
                setLastError(ms.error || 'ISLiM checkpoint not loaded.')
              }
            }
          } else if (msg.type === 'isl.buffer') {
            const fb = Number(msg.frames_buffered || 0)
            const hc = Number(msg.hand_frames_count || 0)
            const wt = Number(msg.window_target || 32)
            setFramesBuffered(fb)
            setHandFramesCount(hc)
            setWindowTarget(wt)
            setRecognitionState((prev) => {
              if (prev === 'model_unavailable' || prev === 'initializing') return prev
              if (hc === 0) return 'waiting_for_hands'
              if (fb >= wt) return 'processing_sequence'
              return 'collecting_frames'
            })
          } else if (msg.type === 'isl.prediction') {
            const pred = msg as unknown as IslPredictionResult
            setLatestPrediction(pred)
            if (pred.status === 'predicted' && pred.text) {
              setRecognitionState('sign_detected')
              if (!pred.is_duplicate) {
                const entry: RecognizedPhraseEntry = {
                  id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
                  text: pred.text,
                  status: pred.status,
                  confidenceScore: pred.confidence_score,
                  avgLogprob: pred.avg_logprob,
                  inferenceMs: pred.inference_ms,
                  uncertaintyNote: pred.uncertainty_note,
                  timestampIso: new Date().toISOString(),
                }
                setRecognizedHistory((prev) => [entry, ...prev].slice(0, 15))
              }
            } else if (pred.status === 'low_confidence') {
              setRecognitionState('low_confidence')
            } else if (pred.status === 'no_sign_detected') {
              setRecognitionState('no_recognized_sign')
            } else if (pred.status === 'insufficient_frames') {
              setRecognitionState(pred.hand_frames_count > 0 ? 'collecting_frames' : 'waiting_for_hands')
            } else if (pred.status === 'model_not_loaded') {
              setRecognitionState('model_unavailable')
              setLastError(pred.error || pred.uncertainty_note || 'ISLiM model not loaded.')
            } else if (pred.status === 'inference_failed') {
              setRecognitionState('error')
              setLastError(pred.error || 'ISLiM inference failed.')
            }
          } else if (msg.type === 'isl.cleared') {
            setFramesBuffered(0)
            setHandFramesCount(0)
            setRecognitionState('waiting_for_hands')
          }
        } catch {
          // ignore malformed event JSON
        }
      }

      ws.onerror = () => {
        if (!cancelled && !manualCloseRef.current) {
          setRecognitionState('backend_unavailable')
          setLastError('Could not maintain ISL recognition WebSocket connection.')
        }
      }

      ws.onclose = (evt) => {
        wsRef.current = null
        if (!cancelled && !manualCloseRef.current) {
          if (evt.code === 1008) {
            setRecognitionState('error')
            setLastError('Authentication expired or unauthorized for ISL recognition channel.')
            return
          }
          setRecognitionState((prev) =>
            prev === 'model_unavailable' || prev === 'error' ? prev : 'backend_unavailable',
          )
        }
      }
    }

    if (!enabled || !isCameraActive) {
      manualCloseRef.current = true
      if (wsRef.current) {
        wsRef.current.close()
        wsRef.current = null
      }
      return
    }

    void connectSocket()

    return () => {
      cancelled = true
      manualCloseRef.current = true
      if (wsRef.current) {
        wsRef.current.close()
        wsRef.current = null
      }
    }
  }, [enabled, isCameraActive, consultationId])

  useEffect(() => {
    const ws = wsRef.current
    if (!enabled || !isCameraActive || !latestSnapshot || !ws || ws.readyState !== WebSocket.OPEN) {
      return
    }
    const key = `${latestSnapshot.frameSeq ?? ''}-${latestSnapshot.serverTimestampMs}`
    if (lastSentSeqRef.current === key) return
    lastSentSeqRef.current = key

    ws.send(
      JSON.stringify({
        type: 'landmarks',
        landmarks: {
          pose: latestSnapshot.landmarks.pose,
          face: latestSnapshot.landmarks.face,
          left_hand: latestSnapshot.landmarks.left_hand,
          right_hand: latestSnapshot.landmarks.right_hand,
        },
        emit_live_preview: Boolean(consultationId),
      }),
    )
  }, [enabled, isCameraActive, latestSnapshot, consultationId])

  const flushRecognition = useCallback(() => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'flush', emit_live_preview: Boolean(consultationId) }))
    }
  }, [consultationId])

  const clearBuffer = useCallback(() => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({ type: 'clear' }))
    }
    setFramesBuffered(0)
    setHandFramesCount(0)
  }, [])

  const effectiveRecognitionState: PreflightRecognitionState =
    !enabled || !isCameraActive ? 'disabled' : recognitionState

  return {
    recognitionState: effectiveRecognitionState,
    modelStatus,
    framesBuffered,
    handFramesCount,
    windowTarget,
    latestPrediction,
    recognizedHistory,
    lastError,
    flushRecognition,
    clearBuffer,
    disconnect,
  }
}
