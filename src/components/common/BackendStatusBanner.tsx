import { useQuery } from '@tanstack/react-query'
import { AlertTriangle, CheckCircle2, Database, Loader2, RefreshCw, WifiOff } from 'lucide-react'
import { checkBackendHealth } from '../../services/apiClient'

export function BackendStatusBanner() {
  const { data, isFetching, refetch } = useQuery({
    queryKey: ['backend-health-ready'],
    queryFn: () => checkBackendHealth(10_000),
    retry: 1,
    refetchInterval: (query) => {
      const state = query.state.data
      // Poll every 5s while initializing/unreachable, every 30s once steady ready
      if (!state || !state.ok || state.payload?.recognition_service?.initializing) {
        return 5_000
      }
      return 30_000
    },
  })

  if (!data) {
    return (
      <div
        role="status"
        className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-navy-200 bg-white px-4 py-2.5 text-xs text-navy-700"
      >
        <span className="inline-flex items-center gap-2 font-medium">
          <Loader2 className="h-4 w-4 animate-spin text-teal-600" />
          Checking SanketCare backend connectivity...
        </span>
      </div>
    )
  }

  const isInitializing = Boolean(data.payload?.recognition_service?.initializing)
  const isDbDown = data.kind === 'database_unavailable'
  const isUnreachable = data.kind === 'unreachable'
  const isDegraded = data.kind === 'degraded' && !isInitializing

  const toneClass = isUnreachable || isDbDown
    ? 'border-rose-200 bg-rose-50 text-rose-900'
    : isDegraded
      ? 'border-amber-200 bg-amber-50 text-amber-900'
      : 'border-teal-200 bg-teal-50/70 text-teal-900'

  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border px-4 py-2.5 text-xs ${toneClass}`}
    >
      <div className="flex flex-wrap items-center gap-2.5">
        {isUnreachable ? (
          <WifiOff className="h-4 w-4 shrink-0 text-rose-700" />
        ) : isDbDown ? (
          <Database className="h-4 w-4 shrink-0 text-rose-700" />
        ) : isInitializing ? (
          <Loader2 className="h-4 w-4 shrink-0 animate-spin text-teal-700" />
        ) : isDegraded ? (
          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700" />
        ) : (
          <CheckCircle2 className="h-4 w-4 shrink-0 text-teal-700" />
        )}
        <span className="font-semibold">{data.message}</span>
        {data.payload && (
          <span className="text-[11px] opacity-85">
            DB: {data.payload.database.connected ? 'OK' : 'Offline'} &bull; MediaPipe:{' '}
            {data.payload.mediapipe.ready ? 'Ready' : 'Unavailable'} &bull; ISLiM:{' '}
            {data.payload.recognition_service.loaded
              ? 'Loaded'
              : data.payload.recognition_service.initializing
                ? 'Initializing...'
                : 'Not Loaded'}
          </span>
        )}
      </div>

      <button
        type="button"
        onClick={() => void refetch()}
        disabled={isFetching}
        className="inline-flex items-center gap-1 rounded-lg border border-current/25 bg-white/80 px-2.5 py-1 text-[11px] font-semibold hover:bg-white disabled:opacity-50 cursor-pointer"
      >
        <RefreshCw className={`h-3 w-3 ${isFetching ? 'animate-spin' : ''}`} />
        Refresh Status
      </button>
    </div>
  )
}
