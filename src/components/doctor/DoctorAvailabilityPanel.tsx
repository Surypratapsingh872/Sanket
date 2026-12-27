import { useState } from 'react'
import { CalendarPlus, Check, Edit3, Trash2, X } from 'lucide-react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '../../hooks/useAuth'
import { apiRequest, classifyApiErrorMessage } from '../../services/apiClient'
import type { AvailabilityRule } from '../../types/telehealth'
import { DoctorProfileVerificationPanel } from './DoctorProfileVerificationPanel'

const WEEKDAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']

function utcTimeToIstLabel(dateStr: string | null | undefined, hhmm: string): string {
  const refDate = dateStr || new Date().toISOString().slice(0, 10)
  const parsed = new Date(`${refDate}T${hhmm}:00Z`)
  if (Number.isNaN(parsed.getTime())) return `${hhmm} UTC`
  return `${parsed.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    timeZone: 'Asia/Kolkata',
  })} IST`
}

export function DoctorAvailabilityPanel() {
  const { user } = useAuth()
  const queryClient = useQueryClient()

  const { data: availability = [] } = useQuery<AvailabilityRule[]>({
    queryKey: ['doctor-my-availability', user?.id],
    enabled: Boolean(user?.id),
    queryFn: () => apiRequest<AvailabilityRule[]>(`/api/doctors/${user!.id}/availability`),
  })

  const [slotMode, setSlotMode] = useState<'specific' | 'weekly'>('specific')
  const [specificDate, setSpecificDate] = useState(() => new Date().toISOString().slice(0, 10))
  const [dayOfWeek, setDayOfWeek] = useState(0)
  const [startTime, setStartTime] = useState('04:30')
  const [endTime, setEndTime] = useState('12:30')
  const [slotMinutes, setSlotMinutes] = useState(30)
  const [isUnavailable, setIsUnavailable] = useState(false)
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null)
  const [editingRuleId, setEditingRuleId] = useState<string | null>(null)
  const [editStart, setEditStart] = useState('')
  const [editEnd, setEditEnd] = useState('')
  const [editDuration, setEditDuration] = useState(30)
  const [editUnavailable, setEditUnavailable] = useState(false)

  const createAvailMutation = useMutation({
    mutationFn: () =>
      apiRequest('/api/doctors/me/availability', {
        method: 'POST',
        body: JSON.stringify({
          specific_date: slotMode === 'specific' ? specificDate : null,
          day_of_week: slotMode === 'weekly' ? dayOfWeek : null,
          start_time: startTime,
          end_time: endTime,
          slot_duration_minutes: slotMinutes,
          is_unavailable: isUnavailable,
        }),
      }),
    onSuccess: async () => {
      setFeedback({ type: 'ok', text: 'Availability window saved.' })
      await queryClient.invalidateQueries({ queryKey: ['doctor-my-availability'] })
      await queryClient.invalidateQueries({ queryKey: ['doctor-dashboard-summary'] })
    },
    onError: (err) => {
      setFeedback({ type: 'err', text: classifyApiErrorMessage(err, 'Could not add availability window.') })
    },
  })

  const updateAvailMutation = useMutation({
    mutationFn: (rule: AvailabilityRule) =>
      apiRequest(`/api/doctors/me/availability/${rule.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          specific_date: rule.specific_date,
          day_of_week: rule.day_of_week,
          start_time: editStart,
          end_time: editEnd,
          slot_duration_minutes: editDuration,
          is_unavailable: editUnavailable,
        }),
      }),
    onSuccess: async () => {
      setEditingRuleId(null)
      setFeedback({ type: 'ok', text: 'Availability window updated.' })
      await queryClient.invalidateQueries({ queryKey: ['doctor-my-availability'] })
      await queryClient.invalidateQueries({ queryKey: ['doctor-dashboard-summary'] })
    },
    onError: (err) => {
      setFeedback({ type: 'err', text: classifyApiErrorMessage(err, 'Could not update availability window.') })
    },
  })

  const toggleUnavailableMutation = useMutation({
    mutationFn: (rule: AvailabilityRule) =>
      apiRequest(`/api/doctors/me/availability/${rule.id}`, {
        method: 'PUT',
        body: JSON.stringify({
          specific_date: rule.specific_date,
          day_of_week: rule.day_of_week,
          start_time: rule.start_time,
          end_time: rule.end_time,
          slot_duration_minutes: rule.slot_duration_minutes,
          is_unavailable: !rule.is_unavailable,
        }),
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['doctor-my-availability'] })
    },
  })

  const deleteAvailMutation = useMutation({
    mutationFn: (id: string) =>
      apiRequest(`/api/doctors/me/availability/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setFeedback({ type: 'ok', text: 'Availability window removed.' })
      await queryClient.invalidateQueries({ queryKey: ['doctor-my-availability'] })
      await queryClient.invalidateQueries({ queryKey: ['doctor-dashboard-summary'] })
    },
  })

  return (
    <div className="space-y-6">
      <DoctorProfileVerificationPanel />

      <div className="rounded-xl border border-navy-200 bg-white p-6">
        <h3 className="flex items-center gap-2 text-base font-bold text-navy-900">
          <CalendarPlus className="h-4 w-4 text-teal-600" /> Manage Availability &amp; Leave Blocks
        </h3>
        <p className="mt-1 text-xs text-navy-500">
          Times are stored in UTC and automatically displayed to patients in <strong>Asia/Kolkata (IST)</strong>.
        </p>

        <div className="mt-4 grid gap-3 rounded-xl border border-navy-100 bg-surface-50 p-4 sm:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">Schedule Mode</label>
            <select
              value={slotMode}
              onChange={(e) => setSlotMode(e.target.value as 'specific' | 'weekly')}
              className="w-full rounded-lg border border-navy-200 bg-white px-2.5 py-2 text-xs"
            >
              <option value="specific">Specific Date</option>
              <option value="weekly">Weekly Recurring</option>
            </select>
          </div>
          {slotMode === 'specific' ? (
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-700">Date</label>
              <input
                type="date"
                value={specificDate}
                onChange={(e) => setSpecificDate(e.target.value)}
                className="w-full rounded-lg border border-navy-200 bg-white px-2.5 py-2 text-xs"
              />
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-semibold text-navy-700">Day of Week</label>
              <select
                value={dayOfWeek}
                onChange={(e) => setDayOfWeek(Number(e.target.value))}
                className="w-full rounded-lg border border-navy-200 bg-white px-2.5 py-2 text-xs"
              >
                {WEEKDAYS.map((d, idx) => (
                  <option key={d} value={idx}>
                    {d}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">Slot Length</label>
            <select
              value={slotMinutes}
              onChange={(e) => setSlotMinutes(Number(e.target.value))}
              className="w-full rounded-lg border border-navy-200 bg-white px-2.5 py-2 text-xs"
            >
              <option value={15}>15 minutes</option>
              <option value={30}>30 minutes</option>
              <option value={45}>45 minutes</option>
              <option value={60}>60 minutes</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">
              Start Time (UTC) &rarr; {utcTimeToIstLabel(slotMode === 'specific' ? specificDate : null, startTime)}
            </label>
            <input
              type="time"
              value={startTime}
              onChange={(e) => setStartTime(e.target.value)}
              className="w-full rounded-lg border border-navy-200 bg-white px-2.5 py-2 text-xs"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-navy-700">
              End Time (UTC) &rarr; {utcTimeToIstLabel(slotMode === 'specific' ? specificDate : null, endTime)}
            </label>
            <input
              type="time"
              value={endTime}
              onChange={(e) => setEndTime(e.target.value)}
              className="w-full rounded-lg border border-navy-200 bg-white px-2.5 py-2 text-xs"
            />
          </div>
          <div className="flex items-end justify-between gap-2">
            <label className="flex items-center gap-1.5 text-xs font-medium text-navy-800">
              <input
                type="checkbox"
                checked={isUnavailable}
                onChange={(e) => setIsUnavailable(e.target.checked)}
              />
              Mark Unavailable
            </label>
            <button
              type="button"
              disabled={createAvailMutation.isPending}
              onClick={() => createAvailMutation.mutate()}
              className="rounded-lg bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-700 cursor-pointer"
            >
              Add Window
            </button>
          </div>
        </div>

        {feedback && (
          <p
            role={feedback.type === 'err' ? 'alert' : 'status'}
            className={`mt-3 text-xs font-semibold ${feedback.type === 'err' ? 'text-rose-700' : 'text-teal-700'}`}
          >
            {feedback.text}
          </p>
        )}

        <div className="mt-4 space-y-2">
          {availability.length === 0 ? (
            <p className="text-xs text-navy-500">No availability windows added yet.</p>
          ) : (
            availability.map((rule) => {
              const isEditing = editingRuleId === rule.id
              return (
                <div
                  key={rule.id}
                  className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-navy-100 bg-surface-50 px-3 py-2 text-xs"
                >
                  {isEditing ? (
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="time"
                        aria-label="Edit start time UTC"
                        value={editStart}
                        onChange={(e) => setEditStart(e.target.value)}
                        className="rounded border border-navy-200 bg-white px-2 py-1 text-xs"
                      />
                      <span>&ndash;</span>
                      <input
                        type="time"
                        aria-label="Edit end time UTC"
                        value={editEnd}
                        onChange={(e) => setEditEnd(e.target.value)}
                        className="rounded border border-navy-200 bg-white px-2 py-1 text-xs"
                      />
                      <select
                        aria-label="Edit slot duration"
                        value={editDuration}
                        onChange={(e) => setEditDuration(Number(e.target.value))}
                        className="rounded border border-navy-200 bg-white px-2 py-1 text-xs"
                      >
                        <option value={15}>15 min</option>
                        <option value={30}>30 min</option>
                        <option value={45}>45 min</option>
                        <option value={60}>60 min</option>
                      </select>
                      <label className="flex items-center gap-1">
                        <input
                          type="checkbox"
                          checked={editUnavailable}
                          onChange={(e) => setEditUnavailable(e.target.checked)}
                        />
                        Unavailable
                      </label>
                      <button
                        type="button"
                        onClick={() => updateAvailMutation.mutate(rule)}
                        className="inline-flex items-center gap-1 rounded bg-teal-600 px-2 py-1 font-semibold text-white cursor-pointer"
                      >
                        <Check className="h-3 w-3" /> Save
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingRuleId(null)}
                        className="inline-flex items-center gap-1 rounded border border-navy-200 bg-white px-2 py-1 cursor-pointer"
                      >
                        <X className="h-3 w-3" /> Cancel
                      </button>
                    </div>
                  ) : (
                    <span>
                      <strong>
                        {rule.specific_date
                          ? rule.specific_date
                          : WEEKDAYS[rule.day_of_week ?? 0]}
                      </strong>{' '}
                      &bull; {rule.start_time}&ndash;{rule.end_time} UTC (
                      {utcTimeToIstLabel(rule.specific_date, rule.start_time)}&ndash;
                      {utcTimeToIstLabel(rule.specific_date, rule.end_time)}) ({rule.slot_duration_minutes} min)
                      {rule.is_unavailable && (
                        <span className="ml-2 rounded bg-rose-100 px-1.5 py-0.5 font-semibold text-rose-700">
                          UNAVAILABLE
                        </span>
                      )}
                    </span>
                  )}

                  {!isEditing && (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => toggleUnavailableMutation.mutate(rule)}
                        className="rounded border border-navy-200 bg-white px-2 py-1 text-[11px] font-medium text-navy-700 hover:bg-navy-50 cursor-pointer"
                      >
                        {rule.is_unavailable ? 'Mark Available' : 'Mark Unavailable'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingRuleId(rule.id)
                          setEditStart(rule.start_time)
                          setEditEnd(rule.end_time)
                          setEditDuration(rule.slot_duration_minutes)
                          setEditUnavailable(rule.is_unavailable)
                        }}
                        className="text-navy-500 hover:text-teal-700 cursor-pointer"
                        aria-label="Edit availability window"
                      >
                        <Edit3 className="h-4 w-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteAvailMutation.mutate(rule.id)}
                        className="text-navy-400 hover:text-rose-600 cursor-pointer"
                        aria-label="Remove availability window"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
