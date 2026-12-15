import { useEffect, useMemo, useRef, useState } from 'react'
import {
  DAY_START_HOUR, DAY_END_HOUR, DAY_START_MIN, DAY_END_MIN, SLOT_MIN, PX_PER_MIN, SNAP_MIN, GRID_HEIGHT,
  statusOf, colorOf, minutesOfDay, minToHHMM, layoutLanes, startOfDay, addDays,
} from './calendarUtils'

const gridBackground = {
  backgroundImage:
    'linear-gradient(#e5e7eb 1px, transparent 1px), linear-gradient(#f3f4f6 1px, transparent 1px)',
  backgroundSize: `100% ${SLOT_MIN * 2 * PX_PER_MIN}px, 100% ${SLOT_MIN * PX_PER_MIN}px`,
}

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v))

/**
 * Vertical time grid used by both the Day (columns = rooms) and Week
 * (columns = days) views. Handles click-to-create, click-to-select,
 * drag-to-move (across columns too) and drag-to-resize with pointer events.
 *
 * columns: [{ key, label, sublabel?, isToday?, date, roomId?, onHeaderClick? }]
 * bookingsByCol: { [colKey]: normalizedBooking[] }
 * onMove(booking, { start: Date, roomId }) / onResize(booking, minutes) / onSlotClick(col, minutes)
 * colorBy: 'therapist' (default) or 'room' — which identity each booking's
 * color encodes. Pick whichever the columns *aren't* already grouped by, so
 * the color always tells you the thing the column itself can't.
 * colorMap: { [id]: { bg, fg, bd } } — from therapistColorMap()/roomColorMap(),
 * matching colorBy.
 */
const TimeGrid = ({
  columns, bookingsByCol, blocksByCol = {}, selectedId, now, minColWidth = 140, compact = false,
  colorBy = 'therapist', colorMap = {},
  onSelect, onSlotClick, onMove, onResize, onRangeSelect, onBlockClick,
}) => {
  const [drag, setDrag] = useState(null)
  const dragRef = useRef(null)
  const justDragged = useRef(false)
  const scrollRef = useRef(null)
  const latest = useRef({})
  latest.current = { columns, onSelect, onMove, onResize, onSlotClick, onRangeSelect }

  // Scroll to "now" (today) or 08:00 when the visible columns change
  const colSig = columns.map((c) => c.key).join('|')
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const hasToday = columns.some((c) => c.isToday)
    const target = hasToday ? minutesOfDay(now) - 90 : 8 * 60
    el.scrollTop = Math.max(0, (clamp(target, DAY_START_MIN, DAY_END_MIN) - DAY_START_MIN) * PX_PER_MIN)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [colSig])

  const dragging = drag !== null
  useEffect(() => {
    if (!dragging) return undefined
    const onPointerMove = (e) => {
      const d = dragRef.current
      if (!d) return
      const dy = e.clientY - d.startY
      const dx = e.clientX - d.startX
      const moved = d.moved || Math.abs(dy) > 4 || Math.abs(dx) > 4
      const deltaMin = Math.round(dy / PX_PER_MIN / SNAP_MIN) * SNAP_MIN
      let colKey = d.colKey
      if (d.mode === 'move') {
        const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-col]')
        if (el) colKey = el.getAttribute('data-col')
      }
      const next = { ...d, moved, deltaMin, colKey }
      dragRef.current = next
      setDrag(next)
    }
    const finish = () => {
      const d = dragRef.current
      dragRef.current = null
      setDrag(null)
      if (!d) return
      const {
        columns: cols, onSelect: select, onMove: move, onResize: resize,
        onSlotClick: slotClick, onRangeSelect: rangeSelect,
      } = latest.current
      if (d.mode === 'range') {
        justDragged.current = true
        setTimeout(() => { justDragged.current = false }, 0)
        const col = cols.find((c) => c.key === d.colKey)
        if (!d.moved) {
          slotClick?.(col, d.startMin)
          return
        }
        const lo = clamp(Math.min(d.startMin, d.startMin + d.deltaMin), DAY_START_MIN, DAY_END_MIN - SNAP_MIN)
        const hi = clamp(Math.max(d.startMin, d.startMin + d.deltaMin) + SNAP_MIN, DAY_START_MIN + SNAP_MIN, DAY_END_MIN)
        rangeSelect?.(col, lo, hi)
        return
      }
      if (!d.moved) {
        select?.(d.booking.id)
        return
      }
      justDragged.current = true
      setTimeout(() => { justDragged.current = false }, 0)
      const b = d.booking
      if (d.mode === 'resize') {
        const minutes = Math.max(SNAP_MIN, b.duration + d.deltaMin)
        if (minutes !== b.duration) resize?.(b, minutes)
        return
      }
      const col = cols.find((c) => c.key === d.colKey)
      const startMin = clamp(minutesOfDay(b.start) + d.deltaMin, DAY_START_MIN, DAY_END_MIN - SNAP_MIN)
      // Day-view columns (room- or therapist-grouped) all share one `date`;
      // Week-view columns are the date being dragged onto. Either way, a
      // column's own `date` is the day the drop should land on.
      const baseDay = col?.date || b.start
      const start = new Date(baseDay)
      start.setHours(0, 0, 0, 0)
      start.setMinutes(startMin)
      // A column anchors to whichever single resource it represents — a
      // room (Day view grouped by room) or a therapist (Day view grouped by
      // therapist); Week columns are plain days and anchor to neither.
      const roomId = col?.roomId != null ? col.roomId : undefined
      const therapistId = col?.therapistId != null ? col.therapistId : undefined
      const roomChanged = roomId != null && String(roomId) !== String(b.roomId)
      const therapistChanged = therapistId != null && String(therapistId) !== String(b.therapistId)
      if (start.getTime() === b.start.getTime() && !roomChanged && !therapistChanged) return
      move?.(b, { start, roomId, therapistId })
    }
    const cancel = (e) => {
      if (e.key === 'Escape') {
        dragRef.current = null
        setDrag(null)
      }
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', finish)
    window.addEventListener('pointercancel', finish)
    window.addEventListener('keydown', cancel)
    return () => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', finish)
      window.removeEventListener('pointercancel', finish)
      window.removeEventListener('keydown', cancel)
    }
  }, [dragging])

  const beginDrag = (e, booking, colKey, mode) => {
    if (e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()
    // A 2-pax booking's secondary occurrence (rendered in its second
    // therapist's column when grouped by therapist) is a read-only echo of
    // the primary occurrence — drag/resize from the primary instead.
    const locked = booking.status === 'cancelled' || booking.__dupSecondary
    const d = {
      booking, colKey, origColKey: colKey, mode: locked ? 'none' : mode,
      startX: e.clientX, startY: e.clientY, deltaMin: 0, moved: false,
    }
    if (locked) {
      // Cancelled bookings are click-only
      onSelect?.(booking.id)
      return
    }
    dragRef.current = d
    setDrag(d)
  }

  // Empty-grid pointerdown: plain click still creates a booking at that
  // slot (unchanged behavior); dragging selects a range for bulk-blocking.
  const beginRangeSelect = (e, col) => {
    if (e.button !== 0 || e.target !== e.currentTarget || justDragged.current) return
    e.preventDefault()
    const rect = e.currentTarget.getBoundingClientRect()
    const minutes = DAY_START_MIN + Math.floor((e.clientY - rect.top) / PX_PER_MIN / SLOT_MIN) * SLOT_MIN
    const d = {
      mode: 'range', colKey: col.key,
      startMin: clamp(minutes, DAY_START_MIN, DAY_END_MIN - SLOT_MIN),
      startX: e.clientX, startY: e.clientY, deltaMin: 0, moved: false,
    }
    dragRef.current = d
    setDrag(d)
  }

  const laidOut = useMemo(() => {
    const map = {}
    columns.forEach((c) => { map[c.key] = layoutLanes(bookingsByCol[c.key] || []) })
    return map
  }, [columns, bookingsByCol])

  const hours = []
  for (let h = DAY_START_HOUR; h < DAY_END_HOUR; h++) hours.push(h)

  const nowMin = minutesOfDay(now)
  const showNow = nowMin >= DAY_START_MIN && nowMin <= DAY_END_MIN
  const nowTop = (nowMin - DAY_START_MIN) * PX_PER_MIN

  const renderBooking = (b, col, { ghost = false } = {}) => {
    const s = statusOf(b.status)
    const c = colorOf(colorMap, colorBy === 'room' ? b.roomId : b.therapistId)
    const isDragged = drag?.moved && drag.booking.id === b.id
    let startMin = minutesOfDay(b.start)
    let duration = b.duration
    if (ghost) {
      if (drag.mode === 'move') startMin = clamp(startMin + drag.deltaMin, DAY_START_MIN, DAY_END_MIN - SNAP_MIN)
      else duration = Math.max(SNAP_MIN, duration + drag.deltaMin)
    }
    const top = (startMin - DAY_START_MIN) * PX_PER_MIN + 1
    const height = Math.max(20, duration * PX_PER_MIN - 3)
    const lanes = ghost ? 1 : b.lanes || 1
    const lane = ghost ? 0 : b.lane || 0
    const w = 100 / lanes
    const cancelled = b.status === 'cancelled'
    const dupSecondary = !!b.__dupSecondary
    const selected = selectedId === b.id
    const endLabel = minToHHMM(startMin + duration)
    const timeLabel = `${minToHHMM(startMin)}–${endLabel}`
    const therapistLabel = [b.therapist?.name, b.therapist2?.name].filter(Boolean).join(' & ')
    // The column already says whichever of room/therapist colorBy is NOT
    // encoding, so only spell out the other one here to avoid redundancy.
    const sub = [
      b.treatment?.name,
      colorBy === 'room' ? b.room?.name : therapistLabel,
      b.roomNumber ? `Rm ${b.roomNumber}` : null,
    ].filter(Boolean).join(' · ')

    return (
      <button
        key={ghost ? `ghost-${b.id}` : b.id}
        type="button"
        aria-label={`${b.guest}, ${timeLabel}, ${s.label}`}
        aria-pressed={selected}
        onPointerDown={ghost ? undefined : (e) => beginDrag(e, b, col.key, 'move')}
        onClick={(e) => { if (e.detail === 0) onSelect?.(b.id) }}
        className="absolute flex flex-col gap-0.5 overflow-hidden rounded-lg text-left select-none touch-none focus:outline-none focus-visible:ring-2 focus-visible:ring-gray-900"
        style={{
          top,
          height,
          left: `calc(${w * lane}% + 3px)`,
          width: `calc(${w}% - 6px)`,
          padding: compact ? '5px 7px' : '7px 10px',
          background: c.bg,
          color: c.fg,
          border: `1px ${cancelled || dupSecondary ? 'dashed' : 'solid'} ${c.bd}`,
          textDecoration: cancelled ? 'line-through' : 'none',
          cursor: cancelled || dupSecondary ? 'pointer' : (drag ? 'grabbing' : 'grab'),
          opacity: isDragged && !ghost ? 0.35 : 1,
          boxShadow: ghost ? '0 8px 24px rgba(17,24,39,0.18)' : (selected ? '0 0 0 2px #111827' : 'none'),
          zIndex: ghost ? 20 : (selected ? 3 : 2),
          pointerEvents: ghost ? 'none' : 'auto',
        }}
      >
        <span className={`flex items-center gap-1.5 font-semibold truncate ${compact ? 'text-xs' : 'text-[13px]'}`}>
          <span className="w-2 h-2 rounded-full flex-none" style={{ background: s.dot }} />
          <span className="truncate">{b.guest}</span>
          {b.pax > 1 && <span className="flex-none opacity-75">×{b.pax}</span>}
          {dupSecondary && <span className="flex-none opacity-75">(2nd)</span>}
        </span>
        {height >= 36 && (
          <span className={`${compact ? 'text-[11px]' : 'text-xs'} opacity-90 truncate`}>
            {compact && b.room?.name ? `${minToHHMM(startMin)} · ${b.room.name}` : timeLabel}
          </span>
        )}
        {height >= 56 && sub && (
          <span className={`${compact ? 'text-[11px]' : 'text-xs'} opacity-90 truncate`}>{sub}</span>
        )}
        {!ghost && !cancelled && !dupSecondary && (
          <span
            aria-hidden="true"
            onPointerDown={(e) => beginDrag(e, b, col.key, 'resize')}
            className="absolute left-0 right-0 bottom-0 h-2 cursor-ns-resize"
          />
        )}
      </button>
    )
  }

  const renderBlock = (bl, col) => {
    // A multi-day block's start/end may fall outside this column's day —
    // clamp to [00:00, 24:00) of the day being rendered so it doesn't
    // position itself using a different day's time-of-day.
    const dayStart = startOfDay(col.date)
    const dayEnd = addDays(dayStart, 1)
    const effStart = bl.start < dayStart ? dayStart : bl.start
    const effEnd = bl.end > dayEnd ? dayEnd : bl.end
    const startMin = minutesOfDay(effStart)
    const durationMin = Math.max(SNAP_MIN, Math.round((effEnd - effStart) / 60000))
    const top = (startMin - DAY_START_MIN) * PX_PER_MIN + 1
    const height = Math.max(20, durationMin * PX_PER_MIN - 3)
    const label = bl.reason || [bl.room?.name, bl.therapist?.name].filter(Boolean).join(' · ') || 'Blocked'
    return (
      <button
        key={`block-${bl.id}`}
        type="button"
        onClick={(e) => { e.stopPropagation(); onBlockClick?.(bl) }}
        onPointerDown={(e) => e.stopPropagation()}
        title={label}
        aria-label={`Blocked: ${label}`}
        className="absolute left-0 right-0 flex items-center gap-1.5 overflow-hidden rounded-lg text-left text-gray-500"
        style={{
          top,
          height,
          margin: '0 3px',
          padding: compact ? '5px 7px' : '7px 10px',
          background: 'repeating-linear-gradient(45deg, #f9fafb, #f9fafb 6px, #f1f1f2 6px, #f1f1f2 12px)',
          border: '1px dashed #d1d5db',
          zIndex: 1,
        }}
      >
        <svg className="w-3 h-3 flex-none" fill="none" viewBox="0 0 24 24" stroke="currentColor" strokeWidth={2} aria-hidden="true">
          <path strokeLinecap="round" d="M5 5l14 14M19 5L5 19" />
        </svg>
        <span className={`truncate font-medium ${compact ? 'text-[11px]' : 'text-xs'}`}>{label}</span>
      </button>
    )
  }

  const gridCols = `repeat(${columns.length}, minmax(${minColWidth}px, 1fr))`

  return (
    <div ref={scrollRef} className="overflow-auto" style={{ maxHeight: 'calc(100vh - 220px)', minHeight: 420 }}>
      <div style={{ minWidth: 64 + columns.length * minColWidth }}>
        {/* Column headers */}
        <div className="flex sticky top-0 z-30 bg-white border-b border-gray-200">
          <div className="w-16 flex-none" />
          <div className="flex-1 grid" style={{ gridTemplateColumns: gridCols }}>
            {columns.map((c) => {
              const Tag = c.onHeaderClick ? 'button' : 'div'
              return (
                <Tag
                  key={c.key}
                  type={c.onHeaderClick ? 'button' : undefined}
                  onClick={c.onHeaderClick}
                  className={`flex items-center gap-2 px-3 py-2.5 border-l border-gray-100 text-left min-w-0 ${c.onHeaderClick ? 'hover:bg-gray-50' : ''}`}
                >
                  {c.render ? c.render() : (
                    <span className="flex flex-col min-w-0">
                      <span className="text-sm font-semibold text-gray-900 truncate">{c.label}</span>
                      {c.sublabel && <span className="text-xs text-gray-500">{c.sublabel}</span>}
                    </span>
                  )}
                </Tag>
              )
            })}
          </div>
        </div>

        {/* Grid body */}
        <div className="flex">
          <div className="w-16 flex-none relative" style={{ height: GRID_HEIGHT }}>
            {hours.filter((h) => !(showNow && columns.some((c) => c.isToday) && Math.abs(h * 60 - nowMin) < 12)).map((h) => (
              <span
                key={h}
                className="absolute right-2.5 text-xs text-gray-500"
                style={{ top: h === DAY_START_HOUR ? 4 : (h * 60 - DAY_START_MIN) * PX_PER_MIN - 7 }}
              >
                {String(h).padStart(2, '0')}:00
              </span>
            ))}
            {showNow && columns.some((c) => c.isToday) && (
              <span
                className="absolute right-1.5 z-10 rounded bg-red-600 px-1.5 py-0.5 text-[11px] font-semibold text-white"
                style={{ top: nowTop - 10 }}
              >
                {minToHHMM(nowMin)}
              </span>
            )}
          </div>

          <div className="flex-1 grid relative" style={{ gridTemplateColumns: gridCols }}>
            {columns.map((c) => {
              const items = laidOut[c.key] || []
              const blockItems = blocksByCol[c.key] || []
              const ghostHere = drag?.moved && drag.colKey === c.key
              const rangeHere = drag?.mode === 'range' && drag.moved && drag.colKey === c.key
              let rangeTop = 0
              let rangeHeight = 0
              if (rangeHere) {
                const lo = Math.min(drag.startMin, drag.startMin + drag.deltaMin)
                const hi = Math.max(drag.startMin, drag.startMin + drag.deltaMin) + SNAP_MIN
                rangeTop = (clamp(lo, DAY_START_MIN, DAY_END_MIN) - DAY_START_MIN) * PX_PER_MIN
                rangeHeight = (clamp(hi, DAY_START_MIN, DAY_END_MIN) - DAY_START_MIN) * PX_PER_MIN - rangeTop
              }
              return (
                <div
                  key={c.key}
                  data-col={c.key}
                  onPointerDown={(e) => beginRangeSelect(e, c)}
                  className="relative border-l border-gray-100 cursor-cell"
                  style={{ height: GRID_HEIGHT, ...gridBackground, backgroundColor: c.isToday && columns.length > 1 ? '#fafafa' : undefined }}
                >
                  {blockItems.map((bl) => renderBlock(bl, c))}
                  {items.map((b) => renderBooking(b, c))}
                  {ghostHere && renderBooking(drag.booking, c, { ghost: true })}
                  {rangeHere && (
                    <div
                      aria-hidden="true"
                      className="absolute left-0 right-0 bg-gray-900/10 border-2 border-dashed border-gray-400 rounded pointer-events-none"
                      style={{ top: rangeTop, height: rangeHeight, zIndex: 10 }}
                    />
                  )}
                  {showNow && c.isToday && (
                    <div aria-hidden="true" className="absolute left-0 right-0 h-0.5 bg-red-600 pointer-events-none z-10" style={{ top: nowTop }} />
                  )}
                </div>
              )
            })}
          </div>
        </div>
      </div>
    </div>
  )
}

export default TimeGrid
