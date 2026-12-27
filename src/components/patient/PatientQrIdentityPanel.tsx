import { useEffect, useRef, useState } from 'react'
import { QRCodeSVG } from 'qrcode.react'
import { AlertTriangle, Check, Copy, QrCode, RefreshCw, ShieldAlert } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { apiRequest } from '../../services/apiClient'
import type { QrTokenGenerated, QrTokenMeta } from '../../types/telehealth'

export function PatientQrIdentityPanel() {
  const { user } = useAuth()
  const queryClient = useQueryClient()
  const [copied, setCopied] = useState(false)
  const [nowMs, setNowMs] = useState(() => Date.now())
  const autoTriggeredRef = useRef(false)

  useEffect(() => {
    const timer = window.setInterval(() => setNowMs(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])

  const cacheKey = ['active-qr-token', user?.id ?? 'anon'] as const

  const { data: activeGenerated = null } = useQuery<QrTokenGenerated | null>({
    queryKey: cacheKey,
    queryFn: () => null,
    staleTime: Infinity,
    gcTime: Infinity,
  })

  const {
    data: tokens = [],
    isLoading,
    error: listError,
  } = useQuery<QrTokenMeta[]>({
    queryKey: ['my-qr-tokens'],
    queryFn: () => apiRequest<QrTokenMeta[]>('/api/qr/tokens'),
  })

  const generateMutation = useMutation({
    mutationFn: () => apiRequest<QrTokenGenerated>('/api/qr/tokens', { method: 'POST' }),
    onSuccess: async (res) => {
      queryClient.setQueryData(cacheKey, res)
      await queryClient.invalidateQueries({ queryKey: ['my-qr-tokens'] })
    },
  })

  const revokeMutation = useMutation({
    mutationFn: (id: string) => apiRequest(`/api/qr/tokens/${id}/revoke`, { method: 'POST' }),
    onSuccess: async (_, id) => {
      if (activeGenerated?.id === id) {
        queryClient.setQueryData(cacheKey, null)
      }
      await queryClient.invalidateQueries({ queryKey: ['my-qr-tokens'] })
    },
  })

  // Auto-generate an expiring QR pass once when the patient visits with no cached active pass
  useEffect(() => {
    if (isLoading || listError || activeGenerated || generateMutation.isPending) return
    if (autoTriggeredRef.current) return
    const hasActive = tokens.some((t) => t.is_active)
    if (!hasActive) {
      autoTriggeredRef.current = true
      const t = window.setTimeout(() => {
        generateMutation.mutate()
      }, 0)
      return () => window.clearTimeout(t)
    }
  }, [isLoading, listError, tokens, activeGenerated, generateMutation])

  async function copyToken(token: string) {
    try {
      await navigator.clipboard?.writeText(token)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      // Clipboard API unavailable in restricted environments
    }
  }

  const errorObj = generateMutation.error || revokeMutation.error || listError

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-navy-100 pb-4">
          <div>
            <h2 className="flex items-center gap-2 text-lg font-bold text-navy-900">
              <QrCode className="h-5 w-5 text-teal-600" />
              QR Health Identity Pass
            </h2>
            <p className="text-xs text-navy-500">
              Contains only an opaque expiring verification token &mdash; zero medical records or secrets.
            </p>
          </div>
          <button
            type="button"
            disabled={generateMutation.isPending}
            onClick={() => generateMutation.mutate()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-700 disabled:opacity-50 cursor-pointer"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${generateMutation.isPending ? 'animate-spin' : ''}`} />
            {generateMutation.isPending
              ? 'Generating QR...'
              : activeGenerated
                ? 'Rotate New QR'
                : 'Generate Expiring QR'}
          </button>
        </div>

        {errorObj && (
          <div
            role="alert"
            className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs text-rose-800"
          >
            <span className="flex items-center gap-1.5 font-medium">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              {errorObj instanceof Error ? errorObj.message : 'Unable to generate QR token.'}
            </span>
            <button
              type="button"
              onClick={() => generateMutation.mutate()}
              className="rounded border border-rose-300 bg-white px-2.5 py-1 font-semibold text-rose-800 hover:bg-rose-100"
            >
              Retry
            </button>
          </div>
        )}

        {activeGenerated ? (
          <div className="mt-5 flex flex-col items-center gap-5 rounded-xl border border-teal-200 bg-teal-50/30 p-6 sm:flex-row">
            <div className="rounded-xl border border-navy-200 bg-white p-3 shadow-xs">
              <QRCodeSVG value={activeGenerated.qr_payload} size={184} level="M" />
            </div>
            <div className="space-y-2.5 text-xs text-navy-800">
              <p className="text-sm font-bold text-navy-900">Active Temporary Health Identity</p>
              <p>
                Token Prefix:{' '}
                <code className="rounded bg-white px-1.5 py-0.5 font-mono">{activeGenerated.token_prefix}...</code>
              </p>
              <p>
                Expires: <strong>{new Date(activeGenerated.expires_at).toLocaleString()}</strong> ({activeGenerated.ttl_minutes} min)
                {' · '}
                {(() => {
                  const diffSec = Math.floor((new Date(activeGenerated.expires_at).getTime() - nowMs) / 1000)
                  if (diffSec <= 0) {
                    return <span className="font-semibold text-rose-700">Expired (Click Rotate New QR)</span>
                  }
                  const mins = Math.floor(diffSec / 60)
                  const secs = diffSec % 60
                  return (
                    <span className="font-semibold text-teal-800">
                      Valid for {mins}m {String(secs).padStart(2, '0')}s
                    </span>
                  )
                })()}
              </p>
              <p className="text-navy-600">
                Show this QR to an authenticated SanketCare doctor. Manual fallback code:{' '}
                <code className="break-all rounded bg-white px-1.5 py-0.5 font-mono select-all">
                  {activeGenerated.token}
                </code>
              </p>
              <div className="flex flex-wrap gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => void copyToken(activeGenerated.token)}
                  className="inline-flex items-center gap-1 rounded-lg border border-navy-200 bg-white px-3 py-1.5 font-semibold text-navy-800 hover:bg-surface-50 cursor-pointer"
                >
                  {copied ? <Check className="h-3.5 w-3.5 text-teal-600" /> : <Copy className="h-3.5 w-3.5" />}
                  {copied ? 'Copied Code' : 'Copy Code'}
                </button>
                <button
                  type="button"
                  disabled={revokeMutation.isPending}
                  onClick={() => revokeMutation.mutate(activeGenerated.id)}
                  className="inline-flex items-center gap-1 rounded-lg border border-rose-200 bg-white px-3 py-1.5 font-semibold text-rose-700 hover:bg-rose-50 cursor-pointer"
                >
                  <ShieldAlert className="h-3.5 w-3.5" /> Revoke Now
                </button>
              </div>
            </div>
          </div>
        ) : (
          <p className="mt-4 text-xs text-navy-600">
            {generateMutation.isPending
              ? 'Generating your encrypted opaque QR health pass...'
              : 'Click Generate Expiring QR above whenever you need a doctor to verify your identity during an in-person or video check-in.'}
          </p>
        )}
      </div>

      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <h3 className="text-sm font-bold text-navy-900">Recent QR Identity Tokens</h3>
        {isLoading ? (
          <p className="mt-3 text-xs text-navy-500">Loading tokens...</p>
        ) : tokens.length === 0 ? (
          <p className="mt-3 text-xs text-navy-500">No QR tokens generated yet.</p>
        ) : (
          <div className="mt-3 space-y-2">
            {tokens.map((t) => (
              <div
                key={t.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-navy-100 bg-surface-50 px-3 py-2 text-xs"
              >
                <div>
                  <span className="font-mono font-semibold text-navy-900">{t.token_prefix}...</span>
                  <span className="ml-2 text-navy-500">
                    Expires {new Date(t.expires_at).toLocaleString()}
                  </span>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${
                      t.is_active ? 'bg-teal-50 text-teal-700' : 'bg-navy-100 text-navy-500'
                    }`}
                  >
                    {t.revoked_at ? 'Revoked' : t.is_active ? 'Active' : 'Expired'}
                  </span>
                  {t.is_active && (
                    <button
                      type="button"
                      onClick={() => revokeMutation.mutate(t.id)}
                      className="text-rose-700 hover:underline cursor-pointer"
                    >
                      Revoke
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  )
}
