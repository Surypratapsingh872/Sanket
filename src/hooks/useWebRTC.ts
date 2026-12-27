import { useCallback, useEffect, useRef, useState } from 'react'
import { apiRequest, buildWsUrl, getAccessToken } from '../services/apiClient'
import type { WebRtcIceConfig } from '../types/telehealth'

export type CallConnectionState =
  | 'idle'
  | 'initializing'
  | 'waiting_for_peer'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'disconnected'
  | 'failed'
  | 'ended'

export interface IncomingSignalingEvent {
  type: string
  [key: string]: unknown
}

interface UseWebRTCOptions {
  consultationId: string
  role: 'patient' | 'doctor'
  enabled: boolean
  onEvent?: (event: IncomingSignalingEvent) => void
}

export function useWebRTC({
  consultationId,
  role,
  enabled,
  onEvent,
}: UseWebRTCOptions) {
  const [connectionState, setConnectionState] = useState<CallConnectionState>('idle')
  const [iceConnectionState, setIceConnectionState] = useState<RTCIceConnectionState>('new')
  const [localStream, setLocalStream] = useState<MediaStream | null>(null)
  const [remoteStream, setRemoteStream] = useState<MediaStream | null>(null)
  const [remoteVideoTracks, setRemoteVideoTracks] = useState(0)
  const [remoteAudioTracks, setRemoteAudioTracks] = useState(0)
  const [micEnabled, setMicEnabled] = useState(true)
  const [camEnabled, setCamEnabled] = useState(true)
  const [videoDevices, setVideoDevices] = useState<MediaDeviceInfo[]>([])
  const [activeCameraId, setActiveCameraId] = useState<string>('')
  const [peerConnected, setPeerConnected] = useState(false)
  const [iceConfig, setIceConfig] = useState<WebRtcIceConfig | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [permissionError, setPermissionError] = useState<string | null>(null)

  const pcRef = useRef<RTCPeerConnection | null>(null)
  const wsRef = useRef<WebSocket | null>(null)
  const localStreamRef = useRef<MediaStream | null>(null)
  const iceConfigRef = useRef<WebRtcIceConfig | null>(null)
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([])
  const onEventRef = useRef(onEvent)
  const reconnectTimerRef = useRef<number | null>(null)
  const iceDisconnectTimerRef = useRef<number | null>(null)
  const reconnectAttemptRef = useRef(0)
  const lastReportedStateRef = useRef<string | null>(null)
  const destroyedRef = useRef(false)
  const startCallRef = useRef<() => Promise<void>>(async () => {})

  useEffect(() => {
    onEventRef.current = onEvent
  }, [onEvent])

  const reportServerConnectionState = useCallback(
    (state: 'connecting' | 'connected' | 'reconnecting' | 'disconnected' | 'failed', reason?: string) => {
      if (!consultationId || destroyedRef.current) return
      if (lastReportedStateRef.current === state) return
      lastReportedStateRef.current = state
      void apiRequest(`/api/consultations/${consultationId}/connection-state`, {
        method: 'POST',
        body: JSON.stringify({ state, reason: reason || null }),
      }).catch(() => {})
    },
    [consultationId],
  )

  const sendSignal = useCallback((payload: Record<string, unknown>) => {
    const ws = wsRef.current
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(payload))
      return true
    }
    return false
  }, [])

  const stopMediaTracks = useCallback(() => {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop())
      localStreamRef.current = null
    }
    setLocalStream(null)
    setRemoteStream(null)
    setRemoteVideoTracks(0)
    setRemoteAudioTracks(0)
  }, [])

  const closePeerConnection = useCallback(() => {
    if (iceDisconnectTimerRef.current !== null) {
      window.clearTimeout(iceDisconnectTimerRef.current)
      iceDisconnectTimerRef.current = null
    }
    if (pcRef.current) {
      pcRef.current.onicecandidate = null
      pcRef.current.ontrack = null
      pcRef.current.onconnectionstatechange = null
      pcRef.current.oniceconnectionstatechange = null
      pcRef.current.close()
      pcRef.current = null
    }
    pendingIceRef.current = []
    setIceConnectionState('closed')
  }, [])

  const ensureMedia = useCallback(async (deviceId?: string) => {
    if (!navigator.mediaDevices?.getUserMedia) {
      throw new Error('Browser media capture API is unavailable (requires HTTPS or localhost).')
    }
    try {
      const constraints: MediaStreamConstraints = {
        audio: true,
        video: deviceId
          ? { deviceId: { exact: deviceId }, width: { ideal: 640 }, height: { ideal: 480 } }
          : { width: { ideal: 640 }, height: { ideal: 480 }, facingMode: 'user' },
      }
      const stream = await navigator.mediaDevices.getUserMedia(constraints)
      localStreamRef.current = stream
      setLocalStream(stream)
      setPermissionError(null)

      const track = stream.getVideoTracks()[0]
      if (track) {
        const settings = track.getSettings()
        if (settings.deviceId) setActiveCameraId(settings.deviceId)
      }

      const devices = await navigator.mediaDevices.enumerateDevices()
      setVideoDevices(devices.filter((d) => d.kind === 'videoinput'))
      return stream
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Camera/microphone permission was denied.'
      setPermissionError(msg)
      throw err
    }
  }, [])

  const createPeer = useCallback(
    (ice: WebRtcIceConfig, stream: MediaStream) => {
      closePeerConnection()
      const pc = new RTCPeerConnection({ iceServers: ice.iceServers })
      const remote = new MediaStream()
      setRemoteStream(remote)

      stream.getTracks().forEach((track) => {
        pc.addTrack(track, stream)
      })

      pc.ontrack = (evt) => {
        evt.streams.forEach((s) => {
          s.getTracks().forEach((t) => {
            if (!remote.getTracks().some((rt) => rt.id === t.id)) {
              remote.addTrack(t)
            }
          })
        })
        if (evt.streams.length === 0 && evt.track && !remote.getTracks().some((rt) => rt.id === evt.track.id)) {
          remote.addTrack(evt.track)
        }
        const nextStream = new MediaStream(remote.getTracks())
        setRemoteStream(nextStream)
        setRemoteVideoTracks(nextStream.getVideoTracks().length)
        setRemoteAudioTracks(nextStream.getAudioTracks().length)
      }

      pc.onicecandidate = (evt) => {
        if (evt.candidate) {
          sendSignal({
            type: 'webrtc.ice_candidate',
            candidate: evt.candidate.toJSON(),
          })
        }
      }

      pc.oniceconnectionstatechange = () => {
        const iceState = pc.iceConnectionState
        setIceConnectionState(iceState)
        if (iceState === 'connected' || iceState === 'completed') {
          if (iceDisconnectTimerRef.current !== null) {
            window.clearTimeout(iceDisconnectTimerRef.current)
            iceDisconnectTimerRef.current = null
          }
          return
        }
        if (iceState === 'disconnected') {
          setConnectionState('reconnecting')
          if (iceDisconnectTimerRef.current !== null) {
            window.clearTimeout(iceDisconnectTimerRef.current)
          }
          // Brief grace period for transient Wi-Fi jitter before forcing ICE restart
          iceDisconnectTimerRef.current = window.setTimeout(() => {
            if (destroyedRef.current || pcRef.current !== pc) return
            if (pc.iceConnectionState !== 'disconnected' && pc.iceConnectionState !== 'failed') return
            if (typeof pc.restartIce === 'function') {
              pc.restartIce()
            }
            if (role === 'doctor' && wsRef.current?.readyState === WebSocket.OPEN) {
              void pc
                .createOffer({ iceRestart: true })
                .then(async (offer) => {
                  await pc.setLocalDescription(offer)
                  sendSignal({ type: 'webrtc.offer', sdp: pc.localDescription })
                })
                .catch(() => {})
            } else {
              sendSignal({ type: 'webrtc.renegotiate', reason: 'ice_disconnected' })
            }
          }, 2_500)
        } else if (iceState === 'failed') {
          setConnectionState('reconnecting')
          if (typeof pc.restartIce === 'function') {
            pc.restartIce()
          }
          if (role === 'doctor' && wsRef.current?.readyState === WebSocket.OPEN) {
            void pc
              .createOffer({ iceRestart: true })
              .then(async (offer) => {
                await pc.setLocalDescription(offer)
                sendSignal({ type: 'webrtc.offer', sdp: pc.localDescription })
              })
              .catch(() => {
                setConnectionState('failed')
                setError('ICE connectivity failed. Configure TURN credentials for cross-network calling.')
              })
          } else {
            sendSignal({ type: 'webrtc.renegotiate', reason: 'ice_failed' })
          }
        }
      }

      pc.onconnectionstatechange = () => {
        const state = pc.connectionState
        if (state === 'connected') {
          setConnectionState('connected')
          setError(null)
          reportServerConnectionState('connected')
        } else if (state === 'connecting') {
          setConnectionState('connecting')
          reportServerConnectionState('connecting')
        } else if (state === 'disconnected') {
          setConnectionState('reconnecting')
        } else if (state === 'failed') {
          setConnectionState('failed')
          setError('WebRTC media connection failed. Verify network/TURN reachability or click Reconnect.')
          reportServerConnectionState('failed', 'ice_connection_failed')
        }
      }

      pcRef.current = pc
      return pc
    },
    [closePeerConnection, reportServerConnectionState, role, sendSignal],
  )

  const createAndSendOffer = useCallback(async (iceRestart = false) => {
    const pc = pcRef.current
    if (!pc) return
    const offer = await pc.createOffer(iceRestart ? { iceRestart: true } : undefined)
    await pc.setLocalDescription(offer)
    sendSignal({ type: 'webrtc.offer', sdp: pc.localDescription })
  }, [sendSignal])

  const startCall = useCallback(async () => {
    if (!consultationId || destroyedRef.current) return
    setConnectionState('initializing')
    setError(null)

    try {
      const [ice, stream] = await Promise.all([
        apiRequest<WebRtcIceConfig>('/api/webrtc/ice-config'),
        localStreamRef.current ? Promise.resolve(localStreamRef.current) : ensureMedia(),
      ])
      if (destroyedRef.current) return
      iceConfigRef.current = ice
      setIceConfig(ice)
      createPeer(ice, stream)
      const token = await getAccessToken()
      const wsUrl = buildWsUrl(`/ws/signaling/${consultationId}`, token)

      if (wsRef.current) {
        wsRef.current.close()
      }
      const ws = new WebSocket(wsUrl)
      wsRef.current = ws

      ws.onopen = () => {
        reconnectAttemptRef.current = 0
        setConnectionState('waiting_for_peer')
      }

      ws.onmessage = async (event) => {
        try {
          const msg = JSON.parse(String(event.data)) as IncomingSignalingEvent
          onEventRef.current?.(msg)

          if (msg.type === 'signaling.ready') {
            const peers = (msg.peers_present as string[]) || []
            setPeerConnected(peers.length > 0)
            if (peers.length > 0 && role === 'doctor') {
              setConnectionState('connecting')
              await createAndSendOffer()
            }
          } else if (msg.type === 'peer.joined') {
            setPeerConnected(true)
            setConnectionState('connecting')
            if (role === 'doctor') {
              await createAndSendOffer()
            }
          } else if (msg.type === 'peer.left') {
            setPeerConnected(false)
            setConnectionState('waiting_for_peer')
            setRemoteStream(null)
            setRemoteVideoTracks(0)
            setRemoteAudioTracks(0)
            lastReportedStateRef.current = null
            const activeIce = iceConfigRef.current || ice
            if (activeIce && localStreamRef.current) {
              createPeer(activeIce, localStreamRef.current)
            }
          } else if (msg.type === 'webrtc.renegotiate' && role === 'doctor') {
            await createAndSendOffer(true)
          } else if (msg.type === 'webrtc.offer' && msg.sdp) {
            const activePc = pcRef.current
            if (!activePc) return
            if (activePc.signalingState !== 'stable') {
              try {
                await activePc.setLocalDescription({ type: 'rollback' })
              } catch {
                // Ignore if rollback is unsupported by the current signaling state
              }
            }
            await activePc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit))
            for (const cand of pendingIceRef.current) {
              await activePc.addIceCandidate(new RTCIceCandidate(cand))
            }
            pendingIceRef.current = []
            const answer = await activePc.createAnswer()
            await activePc.setLocalDescription(answer)
            sendSignal({ type: 'webrtc.answer', sdp: activePc.localDescription })
            setConnectionState('connecting')
          } else if (msg.type === 'webrtc.answer' && msg.sdp) {
            const activePc = pcRef.current
            if (!activePc) return
            await activePc.setRemoteDescription(new RTCSessionDescription(msg.sdp as RTCSessionDescriptionInit))
            for (const cand of pendingIceRef.current) {
              await activePc.addIceCandidate(new RTCIceCandidate(cand))
            }
            pendingIceRef.current = []
          } else if (msg.type === 'webrtc.ice_candidate' && msg.candidate) {
            const activePc = pcRef.current
            if (!activePc) return
            const cand = msg.candidate as RTCIceCandidateInit
            if (activePc.remoteDescription) {
              await activePc.addIceCandidate(new RTCIceCandidate(cand))
            } else {
              pendingIceRef.current.push(cand)
            }
          } else if (msg.type === 'consultation.ended') {
            setConnectionState('ended')
          }
        } catch (err) {
          setError(err instanceof Error ? err.message : 'Signaling error occurred.')
        }
      }

      ws.onerror = () => {
        setError('WebRTC signaling socket error.')
      }

      ws.onclose = () => {
        if (!destroyedRef.current) {
          if (reconnectAttemptRef.current >= 6) {
            setConnectionState((prev) => (prev === 'ended' ? 'ended' : 'disconnected'))
            setError('Signaling connection lost. Click Reconnect Peer to retry.')
            return
          }
          setConnectionState((prev) => (prev === 'ended' ? 'ended' : 'reconnecting'))
          if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current)
          const delayMs = Math.min(2_000 * 2 ** reconnectAttemptRef.current, 15_000)
          reconnectAttemptRef.current += 1
          reconnectTimerRef.current = window.setTimeout(() => {
            if (!destroyedRef.current) {
              void startCallRef.current()
            }
          }, delayMs)
        }
      }
    } catch (err) {
      setConnectionState('failed')
      setError(err instanceof Error ? err.message : 'Failed to initialize WebRTC session.')
    }
  }, [consultationId, createAndSendOffer, createPeer, ensureMedia, role, sendSignal])

  useEffect(() => {
    startCallRef.current = startCall
  }, [startCall])

  useEffect(() => {
    destroyedRef.current = false
    const startTimer =
      enabled && consultationId
        ? window.setTimeout(() => {
            if (!destroyedRef.current) {
              void startCallRef.current()
            }
          }, 0)
        : null
    return () => {
      destroyedRef.current = true
      if (startTimer !== null) window.clearTimeout(startTimer)
      if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current)
      if (wsRef.current) {
        wsRef.current.onclose = null
        wsRef.current.close()
        wsRef.current = null
      }
      closePeerConnection()
      stopMediaTracks()
    }
    // Intentionally start/stop cleanly when enabled or consultationId changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, consultationId])

  const toggleMic = useCallback(() => {
    const stream = localStreamRef.current
    if (!stream) return
    const next = !micEnabled
    stream.getAudioTracks().forEach((t) => {
      t.enabled = next
    })
    setMicEnabled(next)
  }, [micEnabled])

  const toggleCamera = useCallback(() => {
    const stream = localStreamRef.current
    if (!stream) return
    const next = !camEnabled
    stream.getVideoTracks().forEach((t) => {
      t.enabled = next
    })
    setCamEnabled(next)
  }, [camEnabled])

  const switchCamera = useCallback(
    async (newDeviceId: string) => {
      if (!newDeviceId) return
      let newStream: MediaStream | null = null
      try {
        newStream = await navigator.mediaDevices.getUserMedia({
          video: { deviceId: { exact: newDeviceId }, width: { ideal: 640 }, height: { ideal: 480 } },
          audio: false,
        })
        const newVideoTrack = newStream.getVideoTracks()[0]
        if (!newVideoTrack) {
          newStream.getTracks().forEach((t) => t.stop())
          return
        }

        const currentStream = localStreamRef.current
        if (currentStream) {
          currentStream.getVideoTracks().forEach((oldTrack) => {
            oldTrack.stop()
            currentStream.removeTrack(oldTrack)
          })
          currentStream.addTrack(newVideoTrack)
          setLocalStream(new MediaStream(currentStream.getTracks()))
        }

        if (pcRef.current) {
          const sender = pcRef.current.getSenders().find((s) => s.track?.kind === 'video')
          if (sender) {
            await sender.replaceTrack(newVideoTrack)
          }
        }
        newVideoTrack.enabled = camEnabled
        setActiveCameraId(newDeviceId)
      } catch (err) {
        newStream?.getTracks().forEach((t) => t.stop())
        setPermissionError(err instanceof Error ? err.message : 'Unable to switch camera device.')
      }
    },
    [camEnabled],
  )

  const reconnect = useCallback(() => {
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current)
    reconnectAttemptRef.current = 0
    void startCall()
  }, [startCall])

  const hangupLocal = useCallback(() => {
    destroyedRef.current = true
    if (reconnectTimerRef.current) window.clearTimeout(reconnectTimerRef.current)
    if (iceDisconnectTimerRef.current !== null) {
      window.clearTimeout(iceDisconnectTimerRef.current)
      iceDisconnectTimerRef.current = null
    }
    if (wsRef.current) {
      wsRef.current.onclose = null
      wsRef.current.close()
      wsRef.current = null
    }
    closePeerConnection()
    stopMediaTracks()
    setConnectionState('ended')
  }, [closePeerConnection, stopMediaTracks])

  return {
    connectionState,
    iceConnectionState,
    localStream,
    remoteStream,
    remoteVideoTracks,
    remoteAudioTracks,
    micEnabled,
    camEnabled,
    videoDevices,
    activeCameraId,
    peerConnected,
    iceConfig,
    error,
    permissionError,
    toggleMic,
    toggleCamera,
    switchCamera,
    reconnect,
    hangupLocal,
    sendSignal,
  }
}
