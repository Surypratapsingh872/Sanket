import { useEffect, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import jsQR from 'jsqr'
import { Camera, CheckCircle2, QrCode, ShieldAlert, StopCircle, Video } from 'lucide-react'
import { ApiError, apiRequest } from '../../services/apiClient'
import type { QrVerifyResponse } from '../../types/telehealth'

type QrScanStatus = 'invalid' | 'revoked' | 'expired' | 'unauthorized' | 'backend_unavailable' | 'error'

export function DoctorQrScannerPanel() {
  const [manualToken, setManualToken] = useState('')
  const [scanning, setScanning] = useState(false)
  const [result, setResult] = useState<QrVerifyResponse | null>(null)
  const [errorState, setErrorState] = useState<{ kind: QrScanStatus; message: string } | null>(null)
  const [verifying, setVerifying] = useState(false)

  const videoRef = useRef<HTMLVideoElement | null>(null)
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const streamRef = useRef<MediaStream | null>(null)
  const rafRef = useRef<number | null>(null)

  async function verifyToken(token: string) {
    if (!token.trim()) return
    setVerifying(true)
    setErrorState(null)
    try {
      const res = await apiRequest<QrVerifyResponse>('/api/qr/verify', {
        method: 'POST',
        body: JSON.stringify({ token: token.trim() }),
      })
      setResult(res)
      stopCameraScanner()
    } catch (err) {
      setResult(null)
      if (err instanceof ApiError) {
        if (err.kind === 'network' || err.kind === 'timeout') {
          setErrorState({ kind: 'backend_unavailable', message: err.message })
        } else if (err.status === 401 || err.status === 403 && !err.code) {
          setErrorState({ kind: 'unauthorized', message: err.message })
        } else if (err.code === 'revoked') {
          setErrorState({ kind: 'revoked', message: err.message })
        } else if (err.code === 'expired') {
          setErrorState({ kind: 'expired', message: err.message })
        } else if (err.code === 'invalid' || err.status === 404) {
          setErrorState({ kind: 'invalid', message: err.message })
        } else {
          setErrorState({ kind: 'error', message: err.message })
        }
      } else {
        setErrorState({
          kind: 'error',
          message: err instanceof Error ? err.message : 'QR verification failed.',
        })
      }
    } finally {
      setVerifying(false)
    }
  }

  function stopCameraScanner() {
    if (rafRef.current) cancelAnimationFrame(rafRef.current)
    rafRef.current = null
    streamRef.current?.getTracks().forEach((t) => t.stop())
    streamRef.current = null
    setScanning(false)
  }

  async function startCameraScanner() {
    setErrorState(null)
    setResult(null)
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment', width: { ideal: 640 }, height: { ideal: 480 } },
      })
      streamRef.current = stream
      if (videoRef.current) {
        videoRef.current.srcObject = stream
        await videoRef.current.play()
      }
      setScanning(true)

      const tick = () => {
        const video = videoRef.current
        const canvas = canvasRef.current
        if (!video || !canvas || !streamRef.current) return
        if (video.readyState === video.HAVE_ENOUGH_DATA) {
          canvas.width = video.videoWidth
          canvas.height = video.videoHeight
          const ctx = canvas.getContext('2d')
          if (ctx) {
            ctx.drawImage(video, 0, 0, canvas.width, canvas.height)
            const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
            const decoded = jsQR(img.data, img.width, img.height)
            if (decoded?.data) {
              void verifyToken(decoded.data)
              return
            }
          }
        }
        rafRef.current = requestAnimationFrame(tick)
      }
      rafRef.current = requestAnimationFrame(tick)
    } catch (err) {
      setErrorState({
        kind: 'error',
        message: err instanceof Error ? err.message : 'Unable to open camera for QR scanning.',
      })
      stopCameraScanner()
    }
  }

  useEffect(() => {
    return () => stopCameraScanner()
  }, [])

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-100 pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-navy-900">
              <QrCode className="h-5 w-5 text-teal-600" />
              Patient QR Identity Verification
            </h2>
            <p className="text-xs text-navy-500">
              Verify an expiring patient QR identity pass with camera scan or manual token entry. Every scan is audit-logged.
            </p>
          </div>
          {!scanning ? (
            <button
              type="button"
              onClick={() => void startCameraScanner()}
              className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700"
            >
              <Camera className="h-4 w-4" /> Scan QR with Camera
            </button>
          ) : (
            <button
              type="button"
              onClick={stopCameraScanner}
              className="inline-flex items-center gap-1.5 rounded-lg bg-rose-600 px-3.5 py-2 text-xs font-semibold text-white"
            >
              <StopCircle className="h-4 w-4" /> Stop Camera
            </button>
          )}
        </div>

        <div className={scanning ? 'mt-4' : 'hidden'}>
          <video ref={videoRef} muted playsInline className="mx-auto max-h-64 rounded-xl border border-navy-200 bg-navy-950" />
          <canvas ref={canvasRef} className="hidden" />
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            void verifyToken(manualToken)
          }}
          className="mt-4 flex flex-wrap gap-2"
        >
          <input
            type="text"
            value={manualToken}
            onChange={(e) => setManualToken(e.target.value)}
            placeholder="Manual fallback: paste token (m04qr_...)"
            className="min-w-64 flex-1 rounded-lg border border-navy-200 px-3 py-2 text-xs text-navy-900"
          />
          <button
            type="submit"
            disabled={verifying || !manualToken.trim()}
            className="rounded-lg bg-navy-900 px-4 py-2 text-xs font-semibold text-white hover:bg-navy-800 disabled:opacity-50"
          >
            {verifying ? 'Verifying...' : 'Verify Token'}
          </button>
        </form>

        {errorState && (
          <div role="alert" className="mt-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800">
            <ShieldAlert className="h-4 w-4 shrink-0" />
            <div>
              <span className="mr-1.5 rounded bg-rose-200/70 px-1.5 py-0.5 text-[10px] font-bold uppercase text-rose-900">
                {errorState.kind === 'revoked'
                  ? 'Revoked QR'
                  : errorState.kind === 'expired'
                    ? 'Expired QR'
                    : errorState.kind === 'invalid'
                      ? 'Invalid QR'
                      : errorState.kind === 'unauthorized'
                        ? 'Unauthorized Doctor'
                        : errorState.kind === 'backend_unavailable'
                          ? 'Backend Unavailable'
                          : 'Verification Error'}
              </span>
              {errorState.message}
            </div>
          </div>
        )}

        {result && (
          <div className="mt-5 rounded-xl border border-teal-200 bg-teal-50/40 p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-sm font-bold text-navy-900">
                <CheckCircle2 className="h-5 w-5 text-teal-600" />
                Verified Identity: {result.patient.full_name || 'Patient'}
              </div>
              <div className="flex items-center gap-2">
                <span
                  className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                    result.consent_granted
                      ? 'bg-teal-100 text-teal-900'
                      : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {result.consent_granted ? 'Valid QR · Consent Granted' : 'Consent Required'}
                </span>
                <span className="rounded-full bg-white px-2.5 py-0.5 text-xs font-semibold text-navy-700">
                  Language: {result.patient.preferred_language.toUpperCase()}
                </span>
              </div>
            </div>

            <p className="mt-2 text-xs font-medium text-navy-700">{result.consent_message}</p>

            {result.medical_summary ? (
              <div className="mt-3 grid gap-2 rounded-lg bg-white p-3 text-xs text-navy-800 sm:grid-cols-2">
                <p><strong>Allergies:</strong> {result.medical_summary.allergies || 'None reported'}</p>
                <p><strong>Conditions:</strong> {result.medical_summary.existing_conditions || 'None reported'}</p>
                <p><strong>Medications:</strong> {result.medical_summary.current_medications || 'None reported'}</p>
                <p><strong>Emergency Contact:</strong> {result.medical_summary.emergency_contact_name || 'Not listed'}</p>
              </div>
            ) : (
              <p className="mt-2 text-xs text-amber-800">
                Medical details hidden until patient enables record-sharing consent in their portal.
              </p>
            )}

            {result.consultation_id && (
              <div className="mt-4">
                <Link
                  to={`/consultation/${result.consultation_id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-teal-700"
                >
                  <Video className="h-3.5 w-3.5" /> Open Consultation Workspace
                </Link>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  )
}
