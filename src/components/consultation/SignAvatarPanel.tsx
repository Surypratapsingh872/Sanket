import { useEffect, useRef, useState } from 'react'
import { Accessibility, Maximize2, Minimize2, Pause, Play, RotateCcw, Volume2, VolumeX } from 'lucide-react'
import { apiFetchBlob, apiRequest } from '../../services/apiClient'
import type { AvatarLookupResponse } from '../../types/telehealth'
import { Isl3DAvatarCanvas } from './Isl3DAvatarCanvas'

interface SignAvatarPanelProps {
  phrase: string | null
  language: string
}

function SignAvatarActive({ phrase, language }: { phrase: string; language: string }) {
  const [lookup, setLookup] = useState<AvatarLookupResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [fullscreen, setFullscreen] = useState(false)
  const [playingAnim, setPlayingAnim] = useState(false)
  const [frameIndex, setFrameIndex] = useState(0)

  const [audioLoading, setAudioLoading] = useState(false)
  const [audioPlaying, setAudioPlaying] = useState(false)
  const [audioReady, setAudioReady] = useState(false)
  const [audioError, setAudioError] = useState<string | null>(null)
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0)
  const audioRef = useRef<HTMLAudioElement | null>(null)
  const audioUrlRef = useRef<string | null>(null)

  useEffect(() => {
    let active = true
    apiRequest<AvatarLookupResponse>('/api/avatar/lookup', {
      method: 'POST',
      body: JSON.stringify({ text: phrase, language }),
    })
      .then((res) => {
        if (!active) return
        setLookup(res)
        setFrameIndex(0)
        setPlayingAnim(Boolean(res.supported && res.animation_frames.length > 0))
      })
      .catch(() => {
        if (active) setLookup(null)
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [phrase, language])

  useEffect(() => {
    if (!lookup?.supported || !playingAnim || lookup.animation_frames.length === 0) return
    const intervalMs = Math.max(20, Math.round(1000 / Math.max(1, lookup.fps || 24)))
    const timer = window.setInterval(() => {
      setFrameIndex((prev) => (prev + 1) % lookup.animation_frames.length)
    }, intervalMs)
    return () => window.clearInterval(timer)
  }, [lookup, playingAnim])

  useEffect(() => {
    return () => {
      if (audioRef.current) audioRef.current.pause()
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
    }
  }, [])

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.playbackRate = playbackSpeed
    }
  }, [playbackSpeed])

  async function handlePlayAudio() {
    setAudioError(null)
    if (audioRef.current && audioReady) {
      audioRef.current.currentTime = 0
      audioRef.current.playbackRate = playbackSpeed
      await audioRef.current.play()
      setAudioPlaying(true)
      return
    }
    setAudioLoading(true)
    try {
      const blob = await apiFetchBlob('/api/speech/tts', {
        method: 'POST',
        body: JSON.stringify({ text: phrase, language }),
      })
      if (audioUrlRef.current) URL.revokeObjectURL(audioUrlRef.current)
      const url = URL.createObjectURL(blob)
      audioUrlRef.current = url
      const audio = new Audio(url)
      audio.playbackRate = playbackSpeed
      audio.onended = () => setAudioPlaying(false)
      audio.onpause = () => setAudioPlaying(false)
      audioRef.current = audio
      setAudioReady(true)
      await audio.play()
      setAudioPlaying(true)
    } catch (err) {
      setAudioError(err instanceof Error ? err.message : 'TTS audio generation unavailable.')
    } finally {
      setAudioLoading(false)
    }
  }

  function handlePauseAudio() {
    audioRef.current?.pause()
    setAudioPlaying(false)
  }

  function handleStopAudio() {
    if (audioRef.current) {
      audioRef.current.pause()
      audioRef.current.currentTime = 0
    }
    setAudioPlaying(false)
  }

  return (
    <div
      className={`${
        fullscreen
          ? 'fixed inset-4 z-50 flex flex-col bg-white shadow-2xl'
          : 'flex flex-col bg-white'
      } rounded-xl border border-navy-200 p-4`}
    >
      <div className="flex items-center justify-between gap-2 border-b border-navy-100 pb-2.5">
        <div className="flex items-center gap-2">
          <Accessibility className="h-4 w-4 text-teal-600" />
          <h3 className="text-sm font-semibold text-navy-900">ISL Avatar &amp; Audio Accessibility</h3>
        </div>
        <button
          type="button"
          onClick={() => setFullscreen((f) => !f)}
          aria-label={fullscreen ? 'Exit avatar fullscreen' : 'Fullscreen avatar panel'}
          className="rounded-md border border-navy-200 p-1.5 text-navy-600 hover:bg-surface-50"
        >
          {fullscreen ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
        </button>
      </div>

      {loading ? (
        <p className="py-6 text-center text-xs text-navy-500">Checking validated sign asset registry...</p>
      ) : (
        <div className="mt-3 space-y-3">
          <div className="rounded-lg bg-surface-50 p-3">
            <span className="text-[11px] font-semibold uppercase tracking-wide text-navy-500">
              Current Phrase ({language.toUpperCase()})
            </span>
            <p className="mt-1 text-base font-medium text-navy-900">{phrase}</p>
          </div>

          <Isl3DAvatarCanvas
            supported={Boolean(lookup?.supported && lookup.animation_frames.length > 0)}
            frames={lookup?.animation_frames || []}
            frameIndex={frameIndex}
            rigUrl={lookup?.rig_url || null}
          />

          {lookup?.supported || (lookup?.coverage === 'partial' && lookup.animation_frames.length > 0) ? (
            <div className="space-y-2 rounded-lg border border-teal-200 bg-teal-50/30 p-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-teal-800">
                <span className="font-semibold">Validated Gloss: {lookup.gloss}</span>
                <span>Source: {lookup.verified_source}</span>
              </div>
              <div className="flex items-center justify-center gap-2">
                <button
                  type="button"
                  onClick={() => setPlayingAnim((p) => !p)}
                  className="inline-flex items-center gap-1 rounded-md border border-navy-200 bg-white px-2.5 py-1 text-xs font-medium text-navy-800"
                >
                  {playingAnim ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                  {playingAnim ? 'Pause Sign' : 'Play Sign'}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFrameIndex(0)
                    setPlayingAnim(true)
                  }}
                  className="inline-flex items-center gap-1 rounded-md border border-navy-200 bg-white px-2.5 py-1 text-xs font-medium text-navy-800"
                >
                  <RotateCcw className="h-3.5 w-3.5" /> Replay Sign
                </button>
              </div>
            </div>
          ) : (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <p className="font-semibold">Sign Avatar Asset Not Available for This Phrase</p>
              <p className="mt-1 leading-relaxed">
                {lookup?.notice ||
                  'No validated ISL sign animation asset covers this clinical sentence. Showing verified text captions and optional audio playback rather than synthetic unvalidated gestures.'}
              </p>
              {lookup?.normalized_segments && lookup.normalized_segments.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {lookup.normalized_segments.map((seg, i) => (
                    <span
                      key={i}
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        seg.matched ? 'bg-teal-100 text-teal-800' : 'bg-white text-amber-800'
                      }`}
                    >
                      {seg.text}: {seg.matched ? seg.gloss : 'Unsupported'}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-navy-100 pt-2">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-xs font-medium text-navy-600">Audio Playback:</span>
              {!audioPlaying ? (
                <button
                  type="button"
                  disabled={audioLoading}
                  onClick={() => void handlePlayAudio()}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-teal-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-teal-700 disabled:opacity-50"
                >
                  <Volume2 className="h-3.5 w-3.5" />
                  {audioLoading ? 'Generating audio...' : audioReady ? 'Replay' : 'Play Audio'}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={handlePauseAudio}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-navy-300 bg-white px-3 py-1.5 text-xs font-medium text-navy-800"
                >
                  <Pause className="h-3.5 w-3.5" /> Pause
                </button>
              )}
              <button
                type="button"
                onClick={handleStopAudio}
                className="inline-flex items-center gap-1 rounded-lg border border-navy-200 bg-white px-2.5 py-1.5 text-xs font-medium text-navy-700"
              >
                <VolumeX className="h-3.5 w-3.5" /> Stop
              </button>
            </div>
            <label className="flex items-center gap-1.5 text-[11px] font-medium text-navy-600">
              Speed:
              <select
                aria-label="Speech playback speed"
                value={playbackSpeed}
                onChange={(e) => setPlaybackSpeed(Number(e.target.value))}
                className="rounded border border-navy-200 bg-white px-1.5 py-0.5 text-xs text-navy-900"
              >
                <option value={0.85}>0.85x</option>
                <option value={1}>1.0x</option>
                <option value={1.15}>1.15x</option>
              </select>
            </label>
          </div>
          {audioError && <p className="text-xs text-rose-600">{audioError}</p>}
        </div>
      )}
    </div>
  )
}

export function SignAvatarPanel({ phrase, language }: SignAvatarPanelProps) {
  const cleanPhrase = phrase?.trim() || ''
  if (!cleanPhrase) {
    return (
      <div className="flex flex-col rounded-xl border border-navy-200 bg-white p-4">
        <div className="flex items-center gap-2 border-b border-navy-100 pb-2.5">
          <Accessibility className="h-4 w-4 text-teal-600" />
          <h3 className="text-sm font-semibold text-navy-900">ISL Avatar &amp; Audio Accessibility</h3>
        </div>
        <p className="py-6 text-center text-xs text-navy-500">
          When the doctor sends a response, verified captions, optional audio, and any available ISL sign animation appear here.
        </p>
      </div>
    )
  }
  return <SignAvatarActive key={`${cleanPhrase}::${language}`} phrase={cleanPhrase} language={language} />
}
