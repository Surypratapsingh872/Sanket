import { supabase } from '../lib/supabase'
import { getStoredDevDoctorSession } from './devSession'
import type { BackendHealthReady } from '../types/telehealth'

export function resolveApiBaseUrl(): string {
  const configured = import.meta.env.VITE_API_BASE_URL?.trim()
  if (configured) {
    return configured.replace(/\/+$/, '')
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    const { protocol, hostname, port, origin } = window.location
    // Use same-origin Vite proxy for HTTPS tunnels, Vite dev servers (any port),
    // and preview ports so REST (/api, /health) and WSS (/ws) share one origin.
    if (protocol === 'https:' || import.meta.env.DEV || port === '5173' || port === '4173') {
      return origin.replace(/\/+$/, '')
    }
    const host = hostname || '127.0.0.1'
    return `${protocol === 'https:' ? 'https:' : 'http:'}//${host}:8000`
  }
  return 'http://127.0.0.1:8000'
}

export const API_BASE_URL: string = resolveApiBaseUrl()

export type ApiErrorKind = 'network' | 'timeout' | 'auth' | 'server' | 'client'

export class ApiError extends Error {
  status: number
  kind: ApiErrorKind
  code?: string

  constructor(
    message: string,
    status: number,
    kind?: ApiErrorKind,
    code?: string,
  ) {
    super(message)
    this.status = status
    this.kind =
      kind ??
      (status === 401
        ? 'auth'
        : status >= 500
          ? 'server'
          : status === 0
            ? 'network'
            : 'client')
    this.code = code
  }
}

export async function getAccessToken(): Promise<string> {
  const { data } = await supabase.auth.getSession()
  const token = data.session?.access_token
  if (token) {
    return token
  }
  const devSession = getStoredDevDoctorSession()
  if (devSession?.access_token) {
    return devSession.access_token
  }
  throw new ApiError(
    'Authentication session expired. Please sign in again.',
    401,
    'auth',
    'auth_expired',
  )
}

export function buildWsUrl(path: string, accessToken?: string): string {
  const base = resolveApiBaseUrl()
  const normalizedBase = base.replace(/^http/i, (m) =>
    m.toLowerCase() === 'https' ? 'wss' : 'ws',
  )
  const sep = path.includes('?') ? '&' : '?'
  if (!accessToken) {
    return `${normalizedBase}${path}`
  }
  return `${normalizedBase}${path}${sep}token=${encodeURIComponent(accessToken)}`
}

export interface ApiRequestOptions extends RequestInit {
  timeoutMs?: number
}

function _combineAbortSignals(
  externalSignal: AbortSignal | null | undefined,
  timeoutSignal: AbortSignal,
): AbortSignal {
  if (!externalSignal) return timeoutSignal
  const anyFn = (AbortSignal as unknown as { any?: (signals: AbortSignal[]) => AbortSignal }).any
  if (typeof anyFn === 'function') {
    return anyFn([externalSignal, timeoutSignal])
  }
  const relay = new AbortController()
  const abort = () => relay.abort()
  if (externalSignal.aborted || timeoutSignal.aborted) {
    relay.abort()
  } else {
    externalSignal.addEventListener('abort', abort, { once: true })
    timeoutSignal.addEventListener('abort', abort, { once: true })
  }
  return relay.signal
}

async function _authorizedFetch(
  path: string,
  options: ApiRequestOptions = {},
): Promise<Response> {
  const token = await getAccessToken()
  const headers = new Headers(options.headers || {})
  headers.set('Authorization', `Bearer ${token}`)
  if (
    options.body &&
    !(options.body instanceof FormData) &&
    !headers.has('Content-Type')
  ) {
    headers.set('Content-Type', 'application/json')
  }

  const timeoutMs = options.timeoutMs ?? 20_000
  const timeoutController = new AbortController()
  const timerId = globalThis.setTimeout(() => timeoutController.abort(), timeoutMs)
  const signal = _combineAbortSignals(options.signal, timeoutController.signal)

  let response: Response
  try {
    response = await fetch(`${resolveApiBaseUrl()}${path}`, {
      ...options,
      headers,
      signal,
    })
  } catch {
    if (timeoutController.signal.aborted && !options.signal?.aborted) {
      throw new ApiError(
        'Request timed out while waiting for the SanketCare backend.',
        0,
        'timeout',
        'request_timeout',
      )
    }
    throw new ApiError(
      'Backend unreachable. Ensure the SanketCare FastAPI server is running and reachable from this device.',
      0,
      'network',
      'backend_unreachable',
    )
  } finally {
    globalThis.clearTimeout(timerId)
  }

  if (!response.ok) {
    let detail = `Request failed (${response.status})`
    let errCode: string | undefined
    try {
      const errBody = (await response.json()) as {
        detail?:
          | string
          | { code?: string; message?: string }
          | Array<{ loc?: Array<string | number>; msg?: string }>
        error?: string
        code?: string
      }
      errCode = errBody.code
      if (typeof errBody.detail === 'string') {
        detail = errBody.detail
      } else if (Array.isArray(errBody.detail)) {
        const msgs = errBody.detail
          .map((item) => {
            const field = Array.isArray(item.loc) ? item.loc.slice(1).join('.') : ''
            return field ? `${field}: ${item.msg || 'invalid'}` : item.msg || 'Invalid input'
          })
          .filter(Boolean)
        if (msgs.length > 0) detail = msgs.join('; ')
      } else if (errBody.detail && typeof errBody.detail === 'object') {
        detail = errBody.detail.message || detail
        errCode = errCode || errBody.detail.code
      } else if (errBody.error) {
        detail = errBody.error
      }
    } catch {
      // keep HTTP status fallback
    }

    const kind: ApiErrorKind =
      response.status === 401
        ? 'auth'
        : response.status >= 500
          ? 'server'
          : 'client'
    if (response.status === 401 && !errCode) {
      errCode = 'auth_expired'
      detail = detail || 'Authentication expired. Please sign in again.'
    } else if (response.status === 429) {
      errCode = errCode || 'rate_limited'
      detail = detail.includes('Request failed')
        ? 'Too many requests in a short window. Please pause briefly and try again.'
        : detail
    } else if (response.status === 503 && !errCode) {
      errCode = 'service_unavailable'
    }
    throw new ApiError(detail, response.status, kind, errCode)
  }

  return response
}

export async function apiRequest<T>(
  path: string,
  options: ApiRequestOptions = {},
): Promise<T> {
  const response = await _authorizedFetch(path, options)
  if (response.status === 204) {
    return undefined as T
  }
  return (await response.json()) as T
}

export async function apiFetchBlob(
  path: string,
  options: ApiRequestOptions = {},
): Promise<Blob> {
  const response = await _authorizedFetch(path, options)
  return response.blob()
}

export async function checkBackendHealth(
  timeoutMs = 6_000,
): Promise<{ ok: boolean; kind: 'ready' | 'degraded' | 'database_unavailable' | 'unreachable'; message: string; payload?: BackendHealthReady }> {
  const controller = new AbortController()
  const timerId = globalThis.setTimeout(() => controller.abort(), timeoutMs)
  try {
    const resp = await fetch(`${resolveApiBaseUrl()}/health/ready`, {
      method: 'GET',
      signal: controller.signal,
    })
    const payload = (await resp.json().catch(() => null)) as BackendHealthReady | null
    if (!resp.ok || !payload) {
      if (payload?.database && !payload.database.connected) {
        return {
          ok: false,
          kind: 'database_unavailable',
          message: payload.database.error || 'Database unavailable.',
          payload,
        }
      }
      return {
        ok: false,
        kind: 'degraded',
        message: `Backend reported HTTP ${resp.status}`,
        payload: payload ?? undefined,
      }
    }
    if (payload.status === 'ready') {
      return {
        ok: true,
        kind: 'ready',
        message: 'Backend online: Database, MediaPipe, ISLiM & WebSockets ready.',
        payload,
      }
    }
    const isInitializing = Boolean(payload.recognition_service?.initializing)
    return {
      ok: true,
      kind: 'degraded',
      message: isInitializing
        ? 'Backend online: Database connected; ISLiM pretrained model is initializing in background...'
        : 'Backend online (Degraded): verify MediaPipe or ISLiM status.',
      payload,
    }
  } catch {
    return {
      ok: false,
      kind: 'unreachable',
      message: 'Backend unreachable. Start the FastAPI service on port 8000 or verify network settings.',
    }
  } finally {
    globalThis.clearTimeout(timerId)
  }
}

export function classifyApiErrorMessage(err: unknown, fallback = 'Request failed.'): string {
  if (err instanceof ApiError) {
    return err.message
  }
  if (err instanceof Error) {
    return err.message
  }
  return fallback
}
