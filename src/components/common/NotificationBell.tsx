import { useEffect, useState } from 'react'
import { Bell, CheckCheck } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiRequest, buildWsUrl, getAccessToken } from '../../services/apiClient'
import type { NotificationItem, NotificationsResponse } from '../../types/telehealth'

export function NotificationBell() {
  const [open, setOpen] = useState(false)
  const queryClient = useQueryClient()

  const { data } = useQuery<NotificationsResponse>({
    queryKey: ['notifications'],
    queryFn: () => apiRequest<NotificationsResponse>('/api/notifications?limit=25'),
    refetchInterval: 30_000,
  })

  useEffect(() => {
    let closed = false
    let ws: WebSocket | null = null
    let retryTimer: number | null = null
    let attempt = 0

    async function connect() {
      try {
        const token = await getAccessToken()
        if (closed) return
        ws = new WebSocket(buildWsUrl('/ws/notifications', token))
        ws.onopen = () => {
          attempt = 0
        }
        ws.onmessage = () => {
          void queryClient.invalidateQueries({ queryKey: ['notifications'] })
          void queryClient.invalidateQueries({ queryKey: ['doctor-consultations'] })
          void queryClient.invalidateQueries({ queryKey: ['patient-consultations'] })
          void queryClient.invalidateQueries({ queryKey: ['my-consultations'] })
          void queryClient.invalidateQueries({ queryKey: ['consultation-detail'] })
          void queryClient.invalidateQueries({ queryKey: ['verified-doctors'] })
        }
        ws.onclose = () => {
          if (closed || attempt >= 6) return
          const delayMs = Math.min(2_000 * 2 ** attempt, 15_000)
          attempt += 1
          retryTimer = window.setTimeout(() => {
            if (!closed) void connect()
          }, delayMs)
        }
      } catch {
        // Polling remains active when WS notifications cannot connect
      }
    }

    void connect()
    return () => {
      closed = true
      if (retryTimer !== null) window.clearTimeout(retryTimer)
      if (ws) {
        ws.onclose = null
        ws.close()
      }
    }
  }, [queryClient])

  async function markRead(item: NotificationItem) {
    if (item.is_read) return
    await apiRequest(`/api/notifications/${item.id}/read`, { method: 'POST' })
    await queryClient.invalidateQueries({ queryKey: ['notifications'] })
  }

  async function markAllRead() {
    await apiRequest('/api/notifications/read-all', { method: 'POST' })
    await queryClient.invalidateQueries({ queryKey: ['notifications'] })
  }

  const unreadCount = data?.unread_count ?? 0
  const items = data?.items ?? []

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-label="Open notifications"
        className="relative inline-flex items-center justify-center rounded-lg border border-navy-200 bg-white p-2 text-navy-700 transition hover:bg-surface-50 focus-visible:outline-2 focus-visible:outline-teal-600"
      >
        <Bell className="h-4 w-4" />
        {unreadCount > 0 && (
          <span className="absolute -top-1 -right-1 flex h-4 min-w-4 items-center justify-center rounded-full bg-teal-600 px-1 text-[10px] font-bold text-white">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="absolute right-0 z-50 mt-2 w-80 rounded-xl border border-navy-100 bg-white p-3 shadow-lg"
        >
          <div className="flex items-center justify-between border-b border-navy-100 pb-2">
            <span className="text-xs font-semibold uppercase tracking-wide text-navy-700">
              Notifications ({unreadCount} unread)
            </span>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={() => void markAllRead()}
                className="inline-flex items-center gap-1 text-xs font-medium text-teal-700 hover:underline"
              >
                <CheckCheck className="h-3.5 w-3.5" /> Mark all read
              </button>
            )}
          </div>

          <div className="mt-2 max-h-72 space-y-2 overflow-y-auto">
            {items.length === 0 ? (
              <p className="py-4 text-center text-xs text-navy-500">No notifications yet.</p>
            ) : (
              items.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => void markRead(item)}
                  className={`w-full rounded-lg border p-2.5 text-left transition ${
                    item.is_read
                      ? 'border-navy-100 bg-surface-50 text-navy-600'
                      : 'border-teal-200 bg-teal-50/40 text-navy-900'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-xs font-semibold">{item.title}</span>
                    {!item.is_read && <span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-teal-600" />}
                  </div>
                  <p className="mt-0.5 text-xs leading-snug text-navy-600">{item.body}</p>
                  <span className="mt-1 block text-[10px] text-navy-400">
                    {new Date(item.created_at).toLocaleString()}
                  </span>
                </button>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  )
}
