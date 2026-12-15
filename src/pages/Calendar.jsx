import { useState, useEffect, useMemo, useCallback } from 'react'
import { bookingAPI, treatmentAPI, therapistAPI, roomAPI, blockAPI, businessHoursAPI } from '../services/api'
import Alert from '../components/Alert'
import ConfirmDialog from '../components/ConfirmDialog'
import SearchableDropdown from '../components/SearchableDropdown'
import TimeGrid from '../components/calendar/TimeGrid'
import MonthGrid from '../components/calendar/MonthGrid'
import BookingPanel from '../components/calendar/BookingPanel'
import BlockModal from '../components/calendar/BlockModal'
import {
  STATUS, STATUS_ORDER, addDays, addMonths, startOfWeek, sameDay, ymd, hhmm, minToHHMM,
  getRange, formatTitle, normalizeBooking, normalizeBlock, therapistColorMap, roomColorMap, colorOf, effectivePrice,
} from '../components/calendar/calendarUtils'
import { bookingsToCsvRows, toCsvContent, downloadCsv } from '../utils/csv'

const VIEWS = [
  { id: 'day', label: 'Day' },
  { id: 'week', label: 'Week' },
  { id: 'month', label: 'Month' },
]

const GROUP_BY = [
  { id: 'room', label: 'By room' },
  { id: 'therapist', label: 'By therapist' },
]

const fmtMove = (d) =>
  d.toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })

// Shape the BookingModal expects (local date/time — not UTC)
const toModalBooking = (b) => ({
  ...b.raw,
  start: ymd(b.start),
  startTime: hhmm(b.start),
  guestName: b.raw.guest_name,
  guestEmail: b.raw.guest_email,
  guestPhone: b.raw.guest_phone,
  treatment: b.treatment,
  therapist: b.therapist,
  therapist2: b.therapist2,
  room: b.room,
  notes: b.raw.notes,
  status: b.status,
  duration: b.raw.duration,
  pax: b.pax,
})

const Calendar = () => {
  const [view, setView] = useState('day')
  const [groupBy, setGroupBy] = useState('room') // Day view only: 'room' | 'therapist'
  const [date, setDate] = useState(() => new Date())
  const [now, setNow] = useState(() => new Date())
  const [bookings, setBookings] = useState([])
  const [blocks, setBlocks] = useState([])
  const [treatments, setTreatments] = useState([])
  const [therapists, setTherapists] = useState([])
  const [rooms, setRooms] = useState([])
  const [businessHours, setBusinessHours] = useState([])
  const [loading, setLoading] = useState(true)
  const [hidden, setHidden] = useState({ cancelled: true })
  const [hiddenTherapists, setHiddenTherapists] = useState({})
  const [hiddenRooms, setHiddenRooms] = useState({})
  const [therapistFilter, setTherapistFilter] = useState('')
  const [roomFilter, setRoomFilter] = useState('')
  const [searchQuery, setSearchQuery] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [selectedBooking, setSelectedBooking] = useState(null)
  const [showModal, setShowModal] = useState(false)
  const [blockModalInitial, setBlockModalInitial] = useState(null)
  const [showBlockModal, setShowBlockModal] = useState(false)
  const [alert, setAlert] = useState(null)
  const [confirmDialog, setConfirmDialog] = useState(null)

  const range = useMemo(() => getRange(view, date), [view, date])
  const rangeKey = `${ymd(range.start)}_${ymd(range.end)}`

  const showAlert = useCallback((type, message, ms = type === 'error' ? 5000 : 3000) => {
    setAlert({ type, message })
    setTimeout(() => setAlert(null), ms)
  }, [])

  // Tick the "now" line every minute
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 60000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    const fetchResources = async () => {
      try {
        const [treatmentsRes, therapistsRes, roomsRes, hoursRes] = await Promise.all([
          treatmentAPI.getAll(),
          therapistAPI.getAll(),
          roomAPI.getAll(),
          businessHoursAPI.getAll(),
        ])
        setTreatments(treatmentsRes.data)
        setTherapists(therapistsRes.data)
        setRooms(roomsRes.data)
        setBusinessHours(hoursRes.data)
      } catch (error) {
        console.error('Error fetching resources:', error)
      }
    }
    fetchResources()
  }, [])

  const fetchBookings = useCallback(async () => {
    try {
      // One query for the visible range, cancelled included; status chips filter client-side
      const response = await bookingAPI.getAll({
        include_cancelled: 'true',
        start: range.start.toISOString(),
        end: new Date(range.end.getTime() - 1).toISOString(),
      })
      setBookings(response.data.map(normalizeBooking))
    } catch (error) {
      console.error('Error fetching bookings:', error)
      showAlert('error', 'Failed to load bookings: ' + (error.response?.data?.message || error.message))
    } finally {
      setLoading(false)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey, showAlert])

  useEffect(() => { fetchBookings() }, [fetchBookings])

  const fetchBlocks = useCallback(async () => {
    try {
      const response = await blockAPI.getAll({
        start: range.start.toISOString(),
        end: new Date(range.end.getTime() - 1).toISOString(),
      })
      setBlocks(response.data.map(normalizeBlock))
    } catch (error) {
      console.error('Error fetching blocks:', error)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rangeKey])

  useEffect(() => { fetchBlocks() }, [fetchBlocks])

  // ---------- derived data ----------
  const dayByRoom = view === 'day' && groupBy === 'room'
  const dayByTherapist = view === 'day' && groupBy === 'therapist'
  const therapistColors = useMemo(() => therapistColorMap(therapists), [therapists])
  const roomColors = useMemo(() => roomColorMap(rooms), [rooms])
  const search = searchQuery.trim().toLowerCase()
  // Each filter is skipped only in the Day-view grouping it'd be redundant
  // for (columns already partition by that resource there); a 2-pax
  // booking matches the therapist filter on either of its therapists.
  const scoped = useMemo(() => bookings.filter((b) =>
    (dayByTherapist || !therapistFilter || String(b.therapistId) === String(therapistFilter) || String(b.therapistId2) === String(therapistFilter)) &&
    (dayByRoom || !roomFilter || String(b.roomId) === String(roomFilter)) &&
    (!search || b.guest?.toLowerCase().includes(search) || b.roomNumber?.toLowerCase().includes(search))
  ), [bookings, therapistFilter, roomFilter, dayByRoom, dayByTherapist, search])

  // A 2-pax booking is hidden if *either* its therapist is toggled off,
  // matching how the therapist filter dropdown already matches on both.
  const visible = useMemo(() => scoped.filter((b) =>
    !hidden[b.status] &&
    !hiddenTherapists[b.therapistId] &&
    !(b.therapistId2 != null && hiddenTherapists[b.therapistId2]) &&
    !hiddenRooms[b.roomId]
  ), [scoped, hidden, hiddenTherapists, hiddenRooms])

  // Legend counts always reflect every therapist/room regardless of which
  // one the Day view happens to be grouped by (unlike dayColumns' counts,
  // which only cover the grouped-by resource) — same bookings-not-scoped
  // source the status chip badges use, so toggling a chip off doesn't
  // change its own count.
  const therapistCounts = useMemo(() => {
    const m = {}
    bookings.forEach((b) => {
      if (b.status === 'cancelled') return
      m[b.therapistId] = (m[b.therapistId] || 0) + 1
      if (b.therapistId2 != null) m[b.therapistId2] = (m[b.therapistId2] || 0) + 1
    })
    return m
  }, [bookings])
  const roomCounts = useMemo(() => {
    const m = {}
    bookings.forEach((b) => {
      if (b.status === 'cancelled') return
      m[b.roomId] = (m[b.roomId] || 0) + 1
    })
    return m
  }, [bookings])

  const counts = useMemo(() => {
    const c = {}
    STATUS_ORDER.forEach((k) => { c[k] = 0 })
    scoped.forEach((b) => {
      if (view === 'month' && b.start.getMonth() !== date.getMonth()) return
      c[b.status] = (c[b.status] || 0) + 1
    })
    return c
  }, [scoped, view, date])

  const activeCount = STATUS_ORDER.filter((k) => k !== 'cancelled').reduce((n, k) => n + counts[k], 0)
  const totalLabel = view === 'day'
    ? `${activeCount} bookings ${sameDay(date, now) ? 'today' : 'this day'}`
    : view === 'week'
      ? `${activeCount} bookings this week`
      : `${activeCount} bookings in ${date.toLocaleDateString('en-GB', { month: 'long' })}`

  const selected = bookings.find((b) => b.id === selectedId) || null

  const dayColumns = useMemo(() => {
    if (groupBy === 'therapist') {
      return therapists.map((t) => {
        const n = bookings.filter((b) =>
          (String(b.therapistId) === String(t.id) || String(b.therapistId2) === String(t.id)) && b.status !== 'cancelled'
        ).length
        return {
          key: `t-${t.id}`,
          therapistId: t.id,
          label: t.name,
          sublabel: `${n} ${n === 1 ? 'booking' : 'bookings'}`,
          date,
          isToday: sameDay(date, now),
        }
      })
    }
    return rooms.map((r) => {
      const n = bookings.filter((b) => String(b.roomId) === String(r.id) && b.status !== 'cancelled').length
      return {
        key: String(r.id),
        roomId: r.id,
        label: r.name,
        sublabel: `${n} ${n === 1 ? 'booking' : 'bookings'}`,
        date,
        isToday: sameDay(date, now),
      }
    })
  }, [groupBy, rooms, therapists, bookings, date, now])

  const weekColumns = useMemo(() => {
    const s = startOfWeek(date)
    return Array.from({ length: 7 }, (_, i) => {
      const d = addDays(s, i)
      const isToday = sameDay(d, now)
      const n = scoped.filter((b) => sameDay(b.start, d) && b.status !== 'cancelled').length
      return {
        key: ymd(d),
        date: d,
        isToday,
        onHeaderClick: () => { setDate(d); setView('day') },
        render: () => (
          <>
            <span className="text-xs font-semibold uppercase tracking-wide text-gray-500">
              {d.toLocaleDateString('en-GB', { weekday: 'short' })}
            </span>
            <span className={`w-7 h-7 rounded-full inline-flex items-center justify-center text-sm font-semibold ${isToday ? 'bg-gray-900 text-white' : 'text-gray-900'}`}>
              {d.getDate()}
            </span>
            <span className="ml-auto text-xs text-gray-500">{n}</span>
          </>
        ),
      }
    })
  }, [date, now, scoped])

  // When grouped by therapist, a 2-pax booking has no single column — it
  // shows (and can be dragged) under its primary therapist's column, and
  // echoes read-only under its secondary's (__dupSecondary, locked in
  // TimeGrid) so that therapist's schedule still reflects it.
  const bookingsByCol = useMemo(() => {
    const map = {}
    if (dayByTherapist) {
      visible.forEach((b) => {
        const key = `t-${b.therapistId}`
        ;(map[key] = map[key] || []).push(b)
        if (b.therapistId2 != null) {
          const key2 = `t-${b.therapistId2}`
          ;(map[key2] = map[key2] || []).push({ ...b, __dupSecondary: true })
        }
      })
      return map
    }
    visible.forEach((b) => {
      const key = view === 'day' ? String(b.roomId) : ymd(b.start)
      ;(map[key] = map[key] || []).push(b)
    })
    return map
  }, [visible, view, dayByTherapist])

  // Day columns = rooms or therapists (whichever groupBy picked), so a
  // block anchored to that same resource renders in its column; week
  // columns are days (any resource), so every block lands in its day's
  // column there. A block with no matching resource for the current Day
  // grouping has no column to sit in — it shows as a banner above the grid.
  const blocksByCol = useMemo(() => {
    const map = {}
    blocks.forEach((bl) => {
      const key = view === 'day'
        ? (dayByTherapist
          ? (bl.therapistId != null ? `t-${bl.therapistId}` : null)
          : (bl.roomId != null ? String(bl.roomId) : null))
        : ymd(bl.start)
      if (key == null) return
      ;(map[key] = map[key] || []).push(bl)
    })
    return map
  }, [blocks, view, dayByTherapist])

  const unanchoredBlocks = useMemo(
    () => (view === 'day' ? blocks.filter((bl) => (dayByTherapist ? bl.therapistId == null : bl.roomId == null)) : []),
    [blocks, view, dayByTherapist]
  )

  const upNext = useMemo(() => {
    if (view !== 'day' || !sameDay(date, now)) return []
    return visible
      .filter((b) => b.start > now && b.status !== 'cancelled' && b.id !== selectedId)
      .sort((a, b) => a.start - b.start)
      .slice(0, 4)
  }, [visible, view, date, now, selectedId])

  // ---------- navigation ----------
  const navigate = (dir) => {
    if (view === 'day') setDate((d) => addDays(d, dir))
    else if (view === 'week') setDate((d) => addDays(d, 7 * dir))
    else setDate((d) => addMonths(d, dir))
  }
  const goToday = () => setDate(new Date())
  const openDay = (d) => { setDate(d); setView('day') }

  // ---------- create / edit ----------
  const openCreate = (day, minutes, { room = null, therapist = null } = {}) => {
    setSelectedBooking({
      start: ymd(day),
      startTime: minToHHMM(minutes),
      guestName: '',
      guestEmail: '',
      guestPhone: '',
      treatment: null,
      therapist,
      room,
      notes: '',
      status: 'tentative',
      duration: '',
      pax: 1,
    })
    setShowModal(true)
  }

  const handleSlotClick = (col, minutes) => {
    if (col.therapistId != null) {
      openCreate(col.date, minutes, { therapist: therapists.find((t) => t.id === col.therapistId) || null })
      return
    }
    const room = col.roomId != null ? rooms.find((r) => r.id === col.roomId) || null : null
    openCreate(col.date, minutes, { room })
  }

  const openEdit = (b) => {
    setSelectedBooking(toModalBooking(b))
    setShowModal(true)
  }

  // ---------- blocks ----------
  const openBlockModal = (initial = null) => {
    setBlockModalInitial(initial)
    setShowBlockModal(true)
  }

  const handleRangeSelect = (col, startMin, endMin) => {
    openBlockModal({
      date: col.date,
      roomId: col.roomId ?? null,
      therapistId: col.therapistId ?? null,
      startTime: minToHHMM(startMin),
      endTime: minToHHMM(endMin),
    })
  }

  const handleBlockClick = (bl) => {
    const label = bl.reason || [bl.room?.name, bl.therapist?.name].filter(Boolean).join(' · ') || 'this block'
    setConfirmDialog({
      isOpen: true,
      title: 'Remove Block',
      message: `Remove the block "${label}" (${fmtMove(bl.start)} – ${hhmm(bl.end)})? The time becomes bookable again.`,
      confirmText: 'Remove Block',
      cancelText: 'Cancel',
      onConfirm: async () => {
        setConfirmDialog(null)
        try {
          await blockAPI.delete(bl.id)
          showAlert('success', 'Block removed')
          fetchBlocks()
        } catch (error) {
          showAlert('error', 'Failed to remove block: ' + (error.response?.data?.message || error.message))
        }
      },
      onCancel: () => setConfirmDialog(null),
    })
  }

  // ---------- updates ----------
  const confirmUpdate = ({ title, message, confirmText, data, booking, success }) => {
    setConfirmDialog({
      isOpen: true,
      title,
      message,
      confirmText,
      cancelText: 'Cancel',
      onConfirm: async () => {
        setConfirmDialog(null)
        try {
          await bookingAPI.update(booking.id, data)
          showAlert('success', success)
          fetchBookings()
        } catch (error) {
          showAlert('error', 'Failed to update booking: ' + (error.response?.data?.message || error.message))
        }
      },
      onCancel: () => setConfirmDialog(null),
    })
  }

  const handleMove = (b, { start, roomId, therapistId }) => {
    // Dragging a 2-pax booking's (primary) column onto its own secondary
    // therapist's column would assign the same person to both pax.
    if (therapistId != null && b.therapistId2 != null && String(therapistId) === String(b.therapistId2)) {
      showAlert('error', `${b.therapist2?.name || 'That therapist'} is already pax 2 on this booking — pick someone else.`)
      return
    }
    const end = new Date(start.getTime() + b.duration * 60000)
    const roomChanged = roomId != null && String(roomId) !== String(b.roomId)
    const therapistChanged = therapistId != null && String(therapistId) !== String(b.therapistId)
    const newRoom = roomChanged ? rooms.find((r) => String(r.id) === String(roomId)) : null
    const newTherapist = therapistChanged ? therapists.find((t) => String(t.id) === String(therapistId)) : null
    const data = { start_time: start.toISOString(), duration: b.duration }
    if (roomChanged) data.room_id = roomId
    if (therapistChanged) data.therapist_id = therapistId
    const withLabel = [newRoom?.name, newTherapist?.name].filter(Boolean).join(' · ')
    confirmUpdate({
      booking: b,
      title: 'Move Booking',
      message: `Move ${b.guest} to ${fmtMove(start)} – ${hhmm(end)}${withLabel ? ` in ${withLabel}` : ''}?`,
      confirmText: 'Move Booking',
      data,
      success: `Booking moved to ${fmtMove(start)}${withLabel ? ` · ${withLabel}` : ''}`,
    })
  }

  const handleResize = (b, minutes) => {
    const end = new Date(b.start.getTime() + minutes * 60000)
    confirmUpdate({
      booking: b,
      title: 'Change Duration',
      message: `Change ${b.guest}'s booking to end at ${hhmm(end)}? The duration becomes ${minutes} minutes.`,
      confirmText: 'Update Duration',
      data: { start_time: b.start.toISOString(), duration: minutes },
      success: `Booking duration updated to ${minutes} minutes`,
    })
  }

  const handleMoveToDay = (b, start) => handleMove(b, { start, roomId: b.roomId })

  const handleComplete = async (b) => {
    try {
      await bookingAPI.update(b.id, { status: 'completed' })
      showAlert('success', `${b.guest} marked as completed`)
      fetchBookings()
    } catch (error) {
      showAlert('error', 'Failed to update booking: ' + (error.response?.data?.message || error.message))
    }
  }

  const handleCancelBooking = (b) => confirmUpdate({
    booking: b,
    title: 'Cancel Booking',
    message: `Cancel ${b.guest}'s booking on ${fmtMove(b.start)}? The time slot will be freed.`,
    confirmText: 'Cancel Booking',
    data: { status: 'cancelled' },
    success: 'Booking cancelled',
  })

  const toggleStatus = (k) => setHidden((h) => ({ ...h, [k]: !h[k] }))
  const toggleTherapist = (id) => setHiddenTherapists((h) => ({ ...h, [id]: !h[id] }))
  const toggleRoom = (id) => setHiddenRooms((h) => ({ ...h, [id]: !h[id] }))

  const handleExport = () => {
    if (visible.length === 0) {
      showAlert('error', 'No bookings to export for the current view/filters')
      return
    }
    const { headers, rows } = bookingsToCsvRows(visible.map((b) => b.raw))
    const label = `${ymd(range.start)}-to-${ymd(addDays(range.end, -1))}`
    downloadCsv(toCsvContent(headers, rows), `spa-bookings-${label}.csv`)
  }

  // ---------- render ----------
  const segBtn = (active) =>
    `px-3 py-1.5 text-xs rounded-md transition-colors ${active ? 'bg-white text-gray-900 font-semibold shadow-sm' : 'text-gray-600 font-medium hover:text-gray-900'}`
  const iconBtn = 'w-10 h-10 border border-gray-200 bg-white rounded-lg flex items-center justify-center text-gray-600 hover:bg-gray-50'
  const showPanel = !!selected

  return (
    <div className="flex flex-col gap-4">
      {/* Header */}
      <header className="bg-white border border-gray-100 rounded-xl px-4 py-3 flex flex-col gap-2.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <h1 className="text-base font-semibold text-gray-900 tracking-tight">Booking Calendar</h1>
            <p className="text-sm text-gray-500">{formatTitle(view, date)}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => navigate(-1)} aria-label={`Previous ${view}`} className={iconBtn}>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 18l-6-6 6-6" /></svg>
              </button>
              <button type="button" onClick={goToday} className="h-8 px-3 border border-gray-200 bg-white rounded-lg text-xs font-medium text-gray-700 hover:bg-gray-50">
                Today
              </button>
              <button type="button" onClick={() => navigate(1)} aria-label={`Next ${view}`} className={iconBtn}>
                <svg className="w-4 h-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 18l6-6-6-6" /></svg>
              </button>
            </div>
            <div role="tablist" aria-label="Calendar view" className="flex bg-gray-100 rounded-lg p-0.5 gap-0.5">
              {VIEWS.map((v) => (
                <button key={v.id} type="button" role="tab" aria-selected={view === v.id} onClick={() => setView(v.id)} className={segBtn(view === v.id)}>
                  {v.label}
                </button>
              ))}
            </div>
            {view === 'day' && (
              <div role="tablist" aria-label="Group Day view by" className="flex bg-gray-100 rounded-lg p-0.5 gap-0.5">
                {GROUP_BY.map((g) => (
                  <button key={g.id} type="button" role="tab" aria-selected={groupBy === g.id} onClick={() => setGroupBy(g.id)} className={segBtn(groupBy === g.id)}>
                    {g.label}
                  </button>
                ))}
              </div>
            )}
            <button
              type="button"
              onClick={handleExport}
              className="h-8 px-3 rounded-lg border border-gray-200 bg-white text-gray-700 text-xs font-semibold flex items-center gap-1.5 hover:bg-gray-50"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true"><path d="M4 16v2a2 2 0 002 2h12a2 2 0 002-2v-2M7 10l5 5 5-5M12 15V3" /></svg>
              Export CSV
            </button>
            <button
              type="button"
              onClick={() => openBlockModal(view !== 'month' ? { date } : null)}
              className="h-8 px-3 rounded-lg border border-gray-200 bg-white text-gray-700 text-xs font-semibold flex items-center gap-1.5 hover:bg-gray-50"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true"><path d="M5 5l14 14M19 5L5 19" /></svg>
              Block time
            </button>
            <button
              type="button"
              onClick={() => openCreate(date, Math.max(9 * 60, Math.ceil((now.getHours() * 60 + now.getMinutes()) / 30) * 30) % (24 * 60))}
              className="h-8 px-3 rounded-lg bg-gray-900 text-white text-xs font-semibold flex items-center gap-1.5 hover:bg-gray-800"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14" /></svg>
              New booking
            </button>
          </div>
        </div>

        {/* Status chips = legend + filter */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 pt-2.5 border-t border-gray-100">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-gray-500 mr-1">{totalLabel}</span>
            {STATUS_ORDER.map((k) => {
              const s = STATUS[k]
              const on = !hidden[k]
              return (
                <button
                  key={k}
                  type="button"
                  aria-pressed={on}
                  onClick={() => toggleStatus(k)}
                  className={`h-7 px-2.5 rounded-full flex items-center gap-1.5 text-[11px] font-medium ${
                    on ? 'bg-white text-gray-900 border border-gray-200' : 'bg-gray-50 text-gray-500 border border-dashed border-gray-300 line-through'
                  }`}
                >
                  <span className="w-2 h-2 rounded-full" style={{ background: on ? s.dot : '#d1d5db' }} />
                  {s.label}
                  <span className="font-semibold">{counts[k]}</span>
                </button>
              )
            })}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <svg className="w-3.5 h-3.5 text-gray-400 absolute left-2.5 top-1/2 -translate-y-1/2" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
                <path strokeLinecap="round" strokeLinejoin="round" d="M21 21l-6-6m2-5a7 7 0 11-14 0 7 7 0 0114 0z" />
              </svg>
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search name or room number..."
                className="h-7 w-48 border border-gray-200 rounded-lg pl-7 pr-2 text-xs text-gray-900 bg-white placeholder-gray-400"
              />
            </div>
            {!dayByTherapist && (
              <label className="flex items-center gap-1.5 text-xs text-gray-700">
                Therapist
                <select
                  value={therapistFilter}
                  onChange={(e) => setTherapistFilter(e.target.value)}
                  className="h-7 border border-gray-200 rounded-lg px-2 text-xs text-gray-900 bg-white"
                >
                  <option value="">All therapists</option>
                  {therapists.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
            )}
            {!dayByRoom && (
              <label className="flex items-center gap-1.5 text-xs text-gray-700">
                Room
                <select
                  value={roomFilter}
                  onChange={(e) => setRoomFilter(e.target.value)}
                  className="h-7 border border-gray-200 rounded-lg px-2 text-xs text-gray-900 bg-white"
                >
                  <option value="">All rooms</option>
                  {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                </select>
              </label>
            )}
          </div>
        </div>

        {view !== 'month' && (dayByTherapist ? rooms.length > 0 : therapists.length > 0) && (
          <div className="flex flex-wrap items-center gap-1.5 pt-2.5 border-t border-gray-100">
            {/* Grouped by therapist, the column already says who — so the
                color instead answers "which room", the thing you'd
                otherwise have to read off each booking individually. */}
            <span className="text-xs text-gray-500 mr-1">{dayByTherapist ? 'Room colors' : 'Therapist colors'}</span>
            {(dayByTherapist ? rooms : therapists).map((item) => {
              const c = colorOf(dayByTherapist ? roomColors : therapistColors, item.id)
              const on = !(dayByTherapist ? hiddenRooms : hiddenTherapists)[item.id]
              const count = (dayByTherapist ? roomCounts : therapistCounts)[item.id] || 0
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={on}
                  onClick={() => (dayByTherapist ? toggleRoom : toggleTherapist)(item.id)}
                  className={`h-6 px-2 rounded-full flex items-center gap-1 text-[11px] font-medium ${
                    on ? '' : 'bg-gray-50 text-gray-400 border border-dashed border-gray-300 line-through'
                  }`}
                  style={on ? { background: c.bg, color: c.fg, border: `1px solid ${c.bd}` } : undefined}
                >
                  {item.name}
                  <span className="font-semibold opacity-80">{count}</span>
                </button>
              )
            })}
          </div>
        )}
      </header>

      {unanchoredBlocks.length > 0 && (
        <div className="flex flex-wrap items-center gap-2">
          {unanchoredBlocks.map((bl) => (
            <button
              key={bl.id}
              type="button"
              onClick={() => handleBlockClick(bl)}
              className="h-9 px-3 rounded-full flex items-center gap-2 text-[13px] font-medium bg-gray-50 border border-dashed border-gray-300 text-gray-600 hover:bg-gray-100"
            >
              <svg className="w-3.5 h-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true"><path strokeLinecap="round" d="M5 5l14 14M19 5L5 19" /></svg>
              {bl.therapist?.name || 'Therapist'} blocked {hhmm(bl.start)}–{hhmm(bl.end)}
              {bl.reason ? ` · ${bl.reason}` : ''}
            </button>
          ))}
        </div>
      )}

      {/* Body */}
      <div className="flex flex-col lg:flex-row gap-4 items-start">
        <section aria-label="Calendar" className="w-full flex-1 min-w-0 bg-white border border-gray-100 rounded-xl overflow-hidden">
          {loading ? (
            <div className="flex justify-center items-center h-96">
              <div className="animate-spin rounded-full h-10 w-10 border-2 border-gray-100 border-t-gray-900" />
            </div>
          ) : view === 'month' ? (
            <MonthGrid
              date={date}
              now={now}
              bookingsByDay={bookingsByCol}
              selectedId={selectedId}
              onSelect={setSelectedId}
              onOpenDay={openDay}
              onCreate={(d) => openCreate(d, 9 * 60)}
              onMoveToDay={handleMoveToDay}
            />
          ) : view === 'day' && rooms.length === 0 ? (
            <div className="py-16 text-center">
              <p className="text-sm font-medium text-gray-900">No rooms yet</p>
              <p className="mt-1 text-sm text-gray-500">Add rooms on the Rooms page to see the day schedule.</p>
            </div>
          ) : (
            <TimeGrid
              columns={view === 'day' ? dayColumns : weekColumns}
              bookingsByCol={bookingsByCol}
              blocksByCol={blocksByCol}
              selectedId={selectedId}
              now={now}
              minColWidth={view === 'day' ? 140 : 110}
              compact={view === 'week'}
              colorBy={dayByTherapist ? 'room' : 'therapist'}
              colorMap={dayByTherapist ? roomColors : therapistColors}
              onSelect={setSelectedId}
              onSlotClick={handleSlotClick}
              onMove={handleMove}
              onResize={handleResize}
              onRangeSelect={handleRangeSelect}
              onBlockClick={handleBlockClick}
            />
          )}
        </section>

        {showPanel && (
          <BookingPanel
            booking={selected}
            now={now}
            upNext={upNext}
            onSelect={setSelectedId}
            onEdit={() => selected && openEdit(selected)}
            onComplete={() => selected && handleComplete(selected)}
            onCancel={() => selected && handleCancelBooking(selected)}
            onClose={() => setSelectedId(null)}
          />
        )}
      </div>

      <p className="text-xs text-gray-500">
        {view === 'month'
          ? 'Drag a booking onto another day to move it. Click a date to open that day by room.'
          : 'Drag a booking to move it, drag its bottom edge to change duration, click an empty slot to start a new booking, or drag across empty slots to block that time.'}
      </p>

      {showModal && (
        <BookingModal
          booking={selectedBooking}
          treatments={treatments}
          therapists={therapists}
          rooms={rooms}
          businessHours={businessHours}
          setAlert={setAlert}
          onClose={() => {
            setShowModal(false)
            setSelectedBooking(null)
          }}
          onSave={() => {
            fetchBookings()
            setShowModal(false)
            setSelectedBooking(null)
          }}
        />
      )}

      {showBlockModal && (
        <BlockModal
          rooms={rooms}
          therapists={therapists}
          initial={blockModalInitial}
          setAlert={setAlert}
          onClose={() => {
            setShowBlockModal(false)
            setBlockModalInitial(null)
          }}
          onSaved={() => {
            fetchBlocks()
            setShowBlockModal(false)
            setBlockModalInitial(null)
          }}
        />
      )}

      {alert && <Alert type={alert.type} message={alert.message} onClose={() => setAlert(null)} />}

      {confirmDialog && (
        <ConfirmDialog
          isOpen={confirmDialog.isOpen}
          title={confirmDialog.title}
          message={confirmDialog.message}
          confirmText={confirmDialog.confirmText}
          cancelText={confirmDialog.cancelText}
          onConfirm={confirmDialog.onConfirm}
          onCancel={confirmDialog.onCancel}
        />
      )}
    </div>
  )
}

const inputCls = 'w-full h-11 px-3.5 border border-gray-200 rounded-lg text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent transition-colors'
const labelCls = 'block text-xs font-medium text-gray-700 mb-1.5'
const sectionHeadCls = 'text-xs font-semibold uppercase tracking-wide text-gray-500 mb-3'

const BookingModal = ({ booking, treatments, therapists, rooms, businessHours = [], setAlert, onClose, onSave }) => {
  const [formData, setFormData] = useState({
    guest_name: booking?.guestName || '',
    guest_email: booking?.guestEmail || '',
    guest_phone: booking?.guestPhone || '',
    nationality: booking?.nationality || '',
    source: booking?.source || '',
    room_number: booking?.room_number || '',
    treatment_id: booking?.treatment?.id || '',
    therapist_id: booking?.therapist?.id || '',
    therapist_id_2: booking?.therapist2?.id || '',
    room_id: booking?.room?.id || '',
    pax: booking?.pax || 1,
    appointment_date: booking?.start || '',
    appointment_time: booking?.startTime || '',
    duration: booking?.duration || '',
    notes: booking?.notes || '',
    status: booking?.status || 'tentative',
    type: booking?.type || 'regular',
    discount_type: booking?.discount_type || 'none',
    discount_amount: booking?.discount_amount || '',
  })
  const [conflicts, setConflicts] = useState([])
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setSaving(true)

    try {
      // Combine date and time into start_time
      const start_time = new Date(`${formData.appointment_date}T${formData.appointment_time}`).toISOString()

      const submitData = {
        ...formData,
        start_time,
      }

      // Convert duration to integer if provided
      if (submitData.duration) {
        submitData.duration = parseInt(submitData.duration, 10)
      }

      submitData.pax = parseInt(formData.pax, 10) || 1
      // Only a 1-pax booking's extra slot is cleared — 2 pax always needs a
      // second therapist, enforced by the Save button being disabled otherwise.
      if (submitData.pax < 2) submitData.therapist_id_2 = ''

      // 'none' isn't a valid discount_type in the DB — it just means no discount
      submitData.discount_type = formData.discount_type === 'none' ? null : formData.discount_type
      submitData.discount_amount = submitData.discount_type ? (parseFloat(formData.discount_amount) || 0) : 0

      // Remove appointment_date and appointment_time from submit data
      delete submitData.appointment_date
      delete submitData.appointment_time

      // Ensure status is included
      if (!submitData.status) {
        submitData.status = 'tentative'
      }

      if (booking?.id) {
        await bookingAPI.update(booking.id, submitData)
      } else {
        await bookingAPI.create(submitData)
      }
      onSave()
    } catch (error) {
      setAlert({
        type: 'error',
        message: 'Failed to save booking: ' + (error.response?.data?.message || error.message)
      })
      setTimeout(() => setAlert(null), 5000)
    } finally {
      setSaving(false)
    }
  }

  const checkConflicts = async () => {
    try {
      // Combine date and time into start_time for conflict checking
      const start_time = new Date(`${formData.appointment_date}T${formData.appointment_time}`).toISOString()

      // Get duration for end_time calculation (use custom duration or treatment duration)
      let duration = formData.duration
      if (!duration && formData.treatment_id) {
        const treatment = treatments.find(t => t.id === parseInt(formData.treatment_id))
        duration = treatment?.duration
      }

      let end_time
      if (duration && formData.appointment_date && formData.appointment_time) {
        const startDate = new Date(`${formData.appointment_date}T${formData.appointment_time}`)
        end_time = new Date(startDate.getTime() + duration * 60000).toISOString()
      }

      if (!start_time || !end_time) return

      const response = await bookingAPI.checkConflicts({
        therapist_id: formData.therapist_id,
        therapist_id_2: Number(formData.pax) === 2 ? formData.therapist_id_2 : null,
        room_id: formData.room_id,
        start_time,
        end_time,
        exclude_booking_id: booking?.id,
      })
      setConflicts(response.data.conflicts)
    } catch (error) {
      console.error('Error checking conflicts:', error)
    }
  }

  useEffect(() => {
    if (formData.therapist_id && formData.room_id && formData.appointment_date && formData.appointment_time && (formData.duration || formData.treatment_id)) {
      checkConflicts()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formData.therapist_id, formData.therapist_id_2, formData.pax, formData.room_id, formData.appointment_date, formData.appointment_time, formData.duration, formData.treatment_id])

  const selectedTreatment = treatments.find((t) => t.id === parseInt(formData.treatment_id))
  const selectedRoom = rooms.find((r) => r.id === parseInt(formData.room_id))
  const effectiveDuration = parseInt(formData.duration) || selectedTreatment?.duration || 0
  const endsAt = formData.appointment_date && formData.appointment_time && effectiveDuration
    ? new Date(new Date(`${formData.appointment_date}T${formData.appointment_time}`).getTime() + effectiveDuration * 60000)
      .toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })
    : null

  const pax = Number(formData.pax) || 1
  const needsSecondTherapist = pax === 2 && !formData.therapist_id_2
  const sameTherapistTwice = pax === 2 && formData.therapist_id_2
    && String(formData.therapist_id_2) === String(formData.therapist_id)
  const overCapacity = selectedRoom && pax > selectedRoom.capacity

  // Mirrors the DB's bookings_before_write() opening-hours check, so the
  // form can warn before the hard DB rejection rather than only after.
  const hoursIssue = (() => {
    if (!formData.appointment_date || !formData.appointment_time || !effectiveDuration) return null
    const start = new Date(`${formData.appointment_date}T${formData.appointment_time}`)
    const end = new Date(start.getTime() + effectiveDuration * 60000)
    const day = businessHours.find((h) => h.day_of_week === start.getDay())
    if (!day) return null
    const weekday = start.toLocaleDateString('en-GB', { weekday: 'long' })
    if (day.is_closed) return `Closed on ${weekday}s`
    const toMin = (t) => { const [h, m] = t.split(':').map(Number); return h * 60 + m }
    const startMin = start.getHours() * 60 + start.getMinutes()
    const endMin = end.getHours() * 60 + end.getMinutes()
    if (start.toDateString() !== end.toDateString() || startMin < toMin(day.open_time) || endMin > toMin(day.close_time)) {
      return `Outside opening hours (${day.open_time.slice(0, 5)}–${day.close_time.slice(0, 5)} on ${weekday}s)`
    }
    return null
  })()

  return (
    <div className="fixed inset-0 bg-black/30 backdrop-blur-sm flex items-center justify-center p-4 z-50">
      <div className="bg-white border border-gray-100 rounded-2xl shadow-xl max-w-2xl w-full max-h-[90vh] overflow-hidden flex flex-col">
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-6 py-4 border-b border-gray-100">
          <h2 className="text-lg font-semibold text-gray-900">
            {booking?.id ? 'Edit Booking' : 'New Booking'}
          </h2>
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

        {/* Content */}
        <div className="px-6 py-5 overflow-y-auto flex-1">
          {conflicts.length > 0 && (
            <div className="mb-5 bg-red-50 border border-red-100 p-3.5 rounded-lg">
              <div className="flex items-start">
                <svg className="w-4 h-4 text-red-600 mr-2 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 9v2m0 4h.01m-6.938 4h13.856c1.54 0 2.502-1.667 1.732-3L13.732 4c-.77-1.333-2.694-1.333-3.464 0L3.34 16c-.77 1.333.192 3 1.732 3z" />
                </svg>
                <div className="flex-1">
                  <p className="font-medium text-red-900 text-xs">Scheduling conflicts detected:</p>
                  <ul className="list-disc list-inside mt-1 text-xs text-red-700 space-y-1">
                    {conflicts.map((conflict) => (
                      <li key={conflict.id}>
                        {conflict.guest_name} - {conflict.treatment.name}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
            </div>
          )}

          {hoursIssue && (
            <div className="mb-5 bg-amber-50 border border-amber-100 p-3.5 rounded-lg">
              <div className="flex items-start">
                <svg className="w-4 h-4 text-amber-600 mr-2 mt-0.5 flex-shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.5} d="M12 8v4m0 4h.01M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                </svg>
                <p className="font-medium text-amber-900 text-xs">{hoursIssue}</p>
              </div>
            </div>
          )}

          <form onSubmit={handleSubmit} className="space-y-6">
            {/* Guest Information */}
            <div>
              <h3 className={sectionHeadCls}>Guest Information</h3>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div>
                  <label className={labelCls}>Guest Name <span className="text-red-500">*</span></label>
                  <input
                    type="text"
                    required
                    className={inputCls}
                    placeholder="Enter guest name"
                    value={formData.guest_name}
                    onChange={(e) => setFormData({ ...formData, guest_name: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>Nationality</label>
                  <input
                    type="text"
                    className={inputCls}
                    placeholder="e.g. Australian"
                    value={formData.nationality}
                    onChange={(e) => setFormData({ ...formData, nationality: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>Guest Email</label>
                  <input
                    type="email"
                    className={inputCls}
                    placeholder="guest@email.com"
                    value={formData.guest_email}
                    onChange={(e) => setFormData({ ...formData, guest_email: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>Guest Phone</label>
                  <input
                    type="text"
                    className={inputCls}
                    placeholder="555-0100"
                    value={formData.guest_phone}
                    onChange={(e) => setFormData({ ...formData, guest_phone: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>Room Number</label>
                  <input
                    type="text"
                    className={inputCls}
                    placeholder="e.g. 204 (for in-room service)"
                    value={formData.room_number}
                    onChange={(e) => setFormData({ ...formData, room_number: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>Source / Company</label>
                  <input
                    type="text"
                    className={inputCls}
                    placeholder="e.g. Walk-in, Booking.com, ABC Travel"
                    value={formData.source}
                    onChange={(e) => setFormData({ ...formData, source: e.target.value })}
                  />
                </div>
              </div>
            </div>

            {/* Booking Details */}
            <div>
              <h3 className={sectionHeadCls}>Booking Details</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mb-3">
                <div>
                  <label className={labelCls}>Type <span className="text-red-500">*</span></label>
                  <select
                    value={formData.type}
                    onChange={(e) => setFormData({ ...formData, type: e.target.value })}
                    className={inputCls}
                    required
                  >
                    <option value="regular">Regular</option>
                    <option value="package">Package</option>
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Status <span className="text-red-500">*</span></label>
                  <select
                    value={formData.status}
                    onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                    className={inputCls}
                    required
                  >
                    {STATUS_ORDER.map((k) => (
                      <option key={k} value={k}>{STATUS[k].label}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className={labelCls}>Pax <span className="text-red-500">*</span></label>
                  <select
                    value={formData.pax}
                    onChange={(e) => setFormData({ ...formData, pax: e.target.value, therapist_id_2: e.target.value === '1' ? '' : formData.therapist_id_2 })}
                    className={inputCls}
                    required
                  >
                    <option value={1}>1 (single therapist)</option>
                    <option value={2}>2 (needs 2 therapists)</option>
                  </select>
                </div>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className={labelCls}>Treatment <span className="text-red-500">*</span></label>
                  <SearchableDropdown
                    options={treatments}
                    value={formData.treatment_id}
                    onChange={(value) => {
                      const treatment = treatments.find(t => t.id === parseInt(value))
                      setFormData({
                        ...formData,
                        treatment_id: value,
                        duration: treatment?.duration || '',
                      })
                    }}
                    placeholder="Search treatments..."
                    displayField="name"
                    subtitleField="duration"
                    required={true}
                  />
                </div>
                <div>
                  <label className={labelCls}>Therapist (pax 1) <span className="text-red-500">*</span></label>
                  <SearchableDropdown
                    options={therapists}
                    value={formData.therapist_id}
                    onChange={(value) => setFormData({ ...formData, therapist_id: value })}
                    placeholder="Search therapists..."
                    displayField="name"
                    required={true}
                  />
                </div>
                <div>
                  <label className={labelCls}>Room <span className="text-red-500">*</span></label>
                  <SearchableDropdown
                    options={rooms}
                    value={formData.room_id}
                    onChange={(value) => setFormData({ ...formData, room_id: value })}
                    placeholder="Search rooms..."
                    displayField="name"
                    subtitleField="capacity"
                    required={true}
                  />
                </div>
              </div>
              {pax === 2 && (
                <div className="grid grid-cols-1 md:grid-cols-3 gap-3 mt-3">
                  <div>
                    <label className={labelCls}>Therapist (pax 2) <span className="text-red-500">*</span></label>
                    <SearchableDropdown
                      options={therapists}
                      value={formData.therapist_id_2}
                      onChange={(value) => setFormData({ ...formData, therapist_id_2: value })}
                      placeholder="Search therapists..."
                      displayField="name"
                      required={true}
                    />
                  </div>
                </div>
              )}
              {needsSecondTherapist && (
                <p className="mt-2 text-xs text-red-600">2 pax needs a second therapist.</p>
              )}
              {sameTherapistTwice && (
                <p className="mt-2 text-xs text-red-600">Pax 1 and pax 2 need different therapists.</p>
              )}
              {overCapacity && (
                <p className="mt-2 text-xs text-amber-600">
                  {selectedRoom.name} holds {selectedRoom.capacity} {selectedRoom.capacity === 1 ? 'pax' : 'pax'} — this booking has {pax}.
                </p>
              )}
            </div>

            {/* Time */}
            <div>
              <h3 className={sectionHeadCls}>Appointment Time</h3>
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <label className={labelCls}>Date <span className="text-red-500">*</span></label>
                  <input
                    type="date"
                    required
                    className={inputCls}
                    value={formData.appointment_date}
                    onChange={(e) => setFormData({ ...formData, appointment_date: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>Time <span className="text-red-500">*</span></label>
                  <input
                    type="time"
                    required
                    className={inputCls}
                    value={formData.appointment_time}
                    onChange={(e) => setFormData({ ...formData, appointment_time: e.target.value })}
                  />
                </div>
                <div>
                  <label className={labelCls}>Duration (minutes)</label>
                  <input
                    type="number"
                    min="1"
                    className={inputCls}
                    placeholder={selectedTreatment?.duration ? String(selectedTreatment.duration) : 'Auto'}
                    value={formData.duration}
                    onChange={(e) => setFormData({ ...formData, duration: e.target.value })}
                  />
                </div>
              </div>
              {formData.treatment_id && (
                <div className="mt-3 p-3.5 bg-gray-50 border border-gray-100 rounded-lg text-sm text-gray-700">
                  <span className="font-medium text-gray-900">Treatment duration:</span> {selectedTreatment?.duration || 0} minutes
                  {formData.duration && (
                    <span className="ml-2">
                      · <span className="font-medium text-gray-900">Custom:</span> {formData.duration} minutes
                    </span>
                  )}
                  {endsAt && (
                    <span className="ml-2 block mt-1">
                      <span className="font-medium text-gray-900">Ends at:</span> {endsAt}
                    </span>
                  )}
                </div>
              )}
            </div>

            {/* Pricing */}
            {selectedTreatment && (
              <div>
                <h3 className={sectionHeadCls}>Pricing</h3>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className={labelCls}>Discount</label>
                    <select
                      value={formData.discount_type}
                      onChange={(e) => setFormData({ ...formData, discount_type: e.target.value })}
                      className={inputCls}
                    >
                      <option value="none">No discount</option>
                      <option value="percentage">Percentage (%)</option>
                      <option value="nominal">Nominal amount</option>
                    </select>
                  </div>
                  {formData.discount_type !== 'none' && (
                    <div>
                      <label className={labelCls}>
                        {formData.discount_type === 'percentage' ? 'Discount %' : 'Discount amount'}
                      </label>
                      <input
                        type="number"
                        min="0"
                        max={formData.discount_type === 'percentage' ? 100 : undefined}
                        step={formData.discount_type === 'percentage' ? 1 : 1000}
                        className={inputCls}
                        placeholder={formData.discount_type === 'percentage' ? 'e.g. 10' : 'e.g. 50000'}
                        value={formData.discount_amount}
                        onChange={(e) => setFormData({ ...formData, discount_amount: e.target.value })}
                      />
                    </div>
                  )}
                </div>
                <div className="mt-3 p-3.5 bg-gray-50 border border-gray-100 rounded-lg text-sm text-gray-700">
                  <span className="font-medium text-gray-900">Treatment price:</span>{' '}
                  {Number(selectedTreatment.price).toLocaleString()}
                  {pax > 1 && <span> × {pax} pax</span>}
                  {formData.discount_type !== 'none' && formData.discount_amount && (
                    <span className="ml-2">
                      · <span className="font-medium text-gray-900">Discount:</span>{' '}
                      {formData.discount_type === 'percentage' ? `${formData.discount_amount}%` : Number(formData.discount_amount).toLocaleString()}
                    </span>
                  )}
                  <span className="block mt-1">
                    <span className="font-medium text-gray-900">Final price:</span>{' '}
                    {effectivePrice(selectedTreatment.price, formData.discount_type, formData.discount_amount, pax).toLocaleString()}
                  </span>
                </div>
              </div>
            )}

            {/* Notes */}
            <div>
              <label className={labelCls}>Notes</label>
              <textarea
                className="w-full px-3.5 py-2.5 border border-gray-200 rounded-lg text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-gray-900 focus:border-transparent transition-colors"
                rows="3"
                placeholder="Add any special requests or notes..."
                value={formData.notes}
                onChange={(e) => setFormData({ ...formData, notes: e.target.value })}
              />
            </div>

            {/* Actions */}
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
                disabled={saving || conflicts.length > 0 || !!hoursIssue || needsSecondTherapist || sameTherapistTwice}
                className="h-11 px-5 bg-gray-900 text-white rounded-lg text-sm font-semibold hover:bg-gray-800 disabled:opacity-50 disabled:cursor-not-allowed transition-colors"
              >
                {saving ? 'Saving...' : 'Save Booking'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

export default Calendar
