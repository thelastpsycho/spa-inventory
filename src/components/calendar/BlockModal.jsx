import { useState } from 'react'
import { blockAPI } from '../../services/api'
import { addDays, startOfDay, ymd } from './calendarUtils'

const inputCls = 'w-full h-11 px-3.5 border border-gray-200 rounded-lg text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent transition-colors'
const labelCls = 'block text-xs font-medium text-gray-700 mb-1.5'
const sectionHeadCls = 'text-xs font-semibold uppercase tracking-wide text-gray-500 mb-3'

const chipCls = (on) =>
  `h-9 px-3 rounded-full text-[13px] font-medium border transition-colors ${
    on ? 'bg-gray-900 text-white border-gray-900' : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
  }`

const toggle = (set, id) => (set.includes(id) ? set.filter((x) => x !== id) : [...set, id])

/**
 * Bulk "block time" creator — one row per selected room/therapist, one row
 * per day in the range unless "all day" (then one continuous row per
 * resource spanning the whole range). Opened either from the header button
 * (blank) or from a drag-select on the Day/Week grid (prefilled).
 */
const BlockModal = ({ rooms, therapists, initial, onClose, onSaved, setAlert }) => {
  const [roomIds, setRoomIds] = useState(initial?.roomId != null ? [initial.roomId] : [])
  const [therapistIds, setTherapistIds] = useState(initial?.therapistId != null ? [initial.therapistId] : [])
  const [startDate, setStartDate] = useState(initial?.date ? ymd(initial.date) : ymd(new Date()))
  const [endDate, setEndDate] = useState(initial?.date ? ymd(initial.date) : ymd(new Date()))
  const [allDay, setAllDay] = useState(!initial?.startTime)
  const [startTime, setStartTime] = useState(initial?.startTime || '09:00')
  const [endTime, setEndTime] = useState(initial?.endTime || '17:00')
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const resourceCount = roomIds.length + therapistIds.length

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')

    if (resourceCount === 0) {
      setError('Pick at least one room or therapist to block.')
      return
    }
    if (new Date(startDate) > new Date(endDate)) {
      setError('End date must be on or after the start date.')
      return
    }
    if (!allDay && endTime <= startTime) {
      setError('End time must be after start time.')
      return
    }

    const resources = [
      ...roomIds.map((id) => ({ room_id: id, therapist_id: null })),
      ...therapistIds.map((id) => ({ room_id: null, therapist_id: id })),
    ]

    const rows = []
    if (allDay) {
      const rangeStart = startOfDay(new Date(startDate))
      const rangeEnd = addDays(startOfDay(new Date(endDate)), 1)
      resources.forEach((res) =>
        rows.push({ ...res, start_time: rangeStart.toISOString(), end_time: rangeEnd.toISOString(), reason })
      )
    } else {
      let day = new Date(startDate)
      const last = new Date(endDate)
      while (day <= last) {
        const s = new Date(`${ymd(day)}T${startTime}`)
        const e2 = new Date(`${ymd(day)}T${endTime}`)
        resources.forEach((res) =>
          rows.push({ ...res, start_time: s.toISOString(), end_time: e2.toISOString(), reason })
        )
        day = addDays(day, 1)
      }
    }

    setSaving(true)
    try {
      await blockAPI.createBulk(rows)
      setAlert?.({ type: 'success', message: `Blocked ${rows.length} ${rows.length === 1 ? 'slot' : 'slots'}` })
      onSaved()
    } catch (err) {
      setError(err.response?.data?.message || err.message)
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <div className="bg-white border border-gray-100 rounded-2xl shadow-xl max-w-xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-gray-100">
          <h2 className="text-lg font-semibold text-gray-900">Block Time</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 flex-none rounded-lg bg-gray-50 text-gray-500 hover:bg-gray-100 flex items-center justify-center"
          >
            <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" aria-hidden="true">
              <path d="M6 6l12 12M18 6L6 18" />
            </svg>
          </button>
        </div>

        <div className="px-6 py-5 overflow-y-auto flex-1">
          {error && (
            <div className="mb-5 bg-red-50 border border-red-100 p-3.5 rounded-lg text-sm text-red-700">{error}</div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            <div>
              <h3 className={sectionHeadCls}>Rooms</h3>
              <div className="flex flex-wrap gap-2">
                {rooms.length === 0 && <p className="text-sm text-gray-400">No rooms yet.</p>}
                {rooms.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    className={chipCls(roomIds.includes(r.id))}
                    onClick={() => setRoomIds((ids) => toggle(ids, r.id))}
                  >
                    {r.name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h3 className={sectionHeadCls}>Therapists</h3>
              <div className="flex flex-wrap gap-2">
                {therapists.length === 0 && <p className="text-sm text-gray-400">No therapists yet.</p>}
                {therapists.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={chipCls(therapistIds.includes(t.id))}
                    onClick={() => setTherapistIds((ids) => toggle(ids, t.id))}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <h3 className={sectionHeadCls}>When</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">
                <div>
                  <label className={labelCls}>Start date</label>
                  <input
                    type="date"
                    required
                    className={inputCls}
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                  />
                </div>
                <div>
                  <label className={labelCls}>End date</label>
                  <input
                    type="date"
                    required
                    className={inputCls}
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-sm text-gray-700 mb-3">
                <input
                  type="checkbox"
                  checked={allDay}
                  onChange={(e) => setAllDay(e.target.checked)}
                  className="h-4 w-4 text-gray-900 focus:ring-2 focus:ring-gray-900 border-gray-300 rounded"
                />
                All day (continuously closed for the whole range)
              </label>

              {!allDay && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Start time</label>
                    <input
                      type="time"
                      required={!allDay}
                      className={inputCls}
                      value={startTime}
                      onChange={(e) => setStartTime(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className={labelCls}>End time</label>
                    <input
                      type="time"
                      required={!allDay}
                      className={inputCls}
                      value={endTime}
                      onChange={(e) => setEndTime(e.target.value)}
                    />
                  </div>
                  {startDate !== endDate && (
                    <p className="md:col-span-2 text-xs text-gray-500">
                      Applies every day from {startDate} to {endDate} at this same time.
                    </p>
                  )}
                </div>
              )}
            </div>

            <div>
              <label className={labelCls}>Reason (optional)</label>
              <input
                type="text"
                className={inputCls}
                placeholder="e.g. Deep cleaning, Day off, Maintenance"
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </div>

            <div className="flex justify-end gap-3 pt-5 border-t border-gray-100">
              <button
                type="button"
                onClick={onClose}
                className="h-11 px-5 border border-gray-200 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-11 px-5 bg-gray-900 text-white rounded-lg text-sm font-semibold hover:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {saving ? 'Blocking…' : resourceCount > 0 ? `Block ${resourceCount} ${resourceCount === 1 ? 'resource' : 'resources'}` : 'Block Time'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

export default BlockModal
