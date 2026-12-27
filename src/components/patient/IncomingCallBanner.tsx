import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { PhoneCall, PhoneOff, Video } from 'lucide-react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { apiRequest } from '../../services/apiClient'
import type { NotificationsResponse } from '../../types/telehealth'

interface IncomingCallBannerProps {
  role?: 'patient' | 'doctor'
}

export function IncomingCallBanner({ role = 'patient' }: IncomingCallBannerProps) {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [dismissedIds, setDismissedIds] = useState<string[]>([])
  const [busyId, setBusyId] = useState<string | null>(null)

  const { data } = useQuery<NotificationsResponse>({
    queryKey: ['notifications'],
    queryFn: () => apiRequest<NotificationsResponse>('/api/notifications?limit=25'),
    refetchInterval: 15_000,
    staleTime: 4_000,
  })

  const incoming = (data?.items ?? []).find(
    (item) =>
      item.event_type === 'consultation.incoming_call' &&
      !item.is_read &&
      Boolean(item.related_resource_id) &&
      !dismissedIds.includes(item.id),
  )

  if (!incoming || !incoming.related_resource_id) {
    return null
  }

  const consultationId = incoming.related_resource_id

  async function respond(action: 'accept' | 'decline') {
    setBusyId(incoming!.id)
    try {
      const serverAction = action === 'decline' && role === 'doctor' ? 'reject' : action
      await apiRequest(`/api/consultations/${consultationId}/call-respond`, {
        method: 'POST',
        body: JSON.stringify({ action: serverAction }),
      })
      await apiRequest(`/api/notifications/${incoming!.id}/read`, { method: 'POST' })
      setDismissedIds((prev) => [...prev, incoming!.id])
      await queryClient.invalidateQueries({ queryKey: ['notifications'] })
      if (action === 'accept') {
        navigate(`/consultation/${consultationId}`)
      }
    } catch {
      setDismissedIds((prev) => [...prev, incoming!.id])
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div
      role="alert"
      className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-teal-500 bg-navy-900 px-5 py-3.5 text-white shadow-md"
    >
      <div className="flex items-center gap-3">
        <span className="flex h-9 w-9 items-center justify-center rounded-full bg-teal-600 text-white">
          <PhoneCall className="h-4 w-4 animate-pulse" />
        </span>
        <div>
          <p className="text-sm font-bold">{incoming.title}</p>
          <p className="text-xs text-navy-200">{incoming.body}</p>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={busyId === incoming.id}
          onClick={() => void respond('accept')}
          className="inline-flex items-center gap-1.5 rounded-lg bg-teal-500 px-3.5 py-2 text-xs font-bold text-white hover:bg-teal-400 disabled:opacity-50 cursor-pointer"
        >
          <Video className="h-3.5 w-3.5" /> Accept &amp; Join Call
        </button>
        <button
          type="button"
          disabled={busyId === incoming.id}
          onClick={() => void respond('decline')}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/25 bg-white/10 px-3.5 py-2 text-xs font-semibold text-white hover:bg-white/20 disabled:opacity-50 cursor-pointer"
        >
          <PhoneOff className="h-3.5 w-3.5" /> Decline
        </button>
      </div>
    </div>
  )
}
