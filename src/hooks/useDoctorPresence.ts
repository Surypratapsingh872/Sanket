import { useCallback, useEffect, useRef, useState } from 'react'
import { apiRequest, getAccessToken, resolveApiBaseUrl } from '../services/apiClient'

export type DoctorPresenceState = 'online' | 'available' | 'busy' | 'in_call' | 'away' | 'offline'

export function useDoctorPresence(enabled: boolean, initialStatus: DoctorPresenceState = 'online') {
  const [availabilityStatus, setAvailabilityStatus] = useState<DoctorPresenceState>(initialStatus)
  const [isOnline, setIsOnline] = useState(false)
  const statusRef = useRef<DoctorPresenceState>(initialStatus)

  useEffect(() => {
    statusRef.current = availabilityStatus
  }, [availabilityStatus])

  const sendHeartbeat = useCallback(async (targetStatus: DoctorPresenceState) => {
    try {
      const res = await apiRequest<{
        availability_status: DoctorPresenceState
        is_online: boolean
      }>('/api/doctors/me/heartbeat', {
        method: 'POST',
        body: JSON.stringify({ availability_status: targetStatus }),
      })
      setAvailabilityStatus(res.availability_status)
      setIsOnline(res.is_online)
    } catch {
      // keep silent during background heartbeat failures
    }
  }, [])

  const updatePresenceStatus = useCallback(
    async (nextStatus: DoctorPresenceState) => {
      setAvailabilityStatus(nextStatus)
      statusRef.current = nextStatus
      await sendHeartbeat(nextStatus)
    },
    [sendHeartbeat],
  )

  const markOfflineKeepalive = useCallback(async () => {
    try {
      const token = await getAccessToken()
      void fetch(`${resolveApiBaseUrl()}/api/doctors/me/heartbeat`, {
        method: 'POST',
        keepalive: true,
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ availability_status: 'offline' }),
      }).catch(() => {})
    } catch {
      // already signed out
    }
  }, [])

  useEffect(() => {
    if (!enabled) return
    const t0 = window.setTimeout(() => {
      if (statusRef.current !== 'offline') {
        void sendHeartbeat(statusRef.current)
      }
    }, 0)
    const interval = window.setInterval(() => {
      if (statusRef.current !== 'offline') {
        void sendHeartbeat(statusRef.current)
      }
    }, 20_000)

    const onBeforeUnload = () => {
      void markOfflineKeepalive()
    }
    window.addEventListener('beforeunload', onBeforeUnload)
    window.addEventListener('pagehide', onBeforeUnload)

    return () => {
      window.clearTimeout(t0)
      window.clearInterval(interval)
      window.removeEventListener('beforeunload', onBeforeUnload)
      window.removeEventListener('pagehide', onBeforeUnload)
    }
  }, [enabled, sendHeartbeat, markOfflineKeepalive])

  return {
    availabilityStatus,
    isOnline,
    updatePresenceStatus,
    markOfflineKeepalive,
  }
}
