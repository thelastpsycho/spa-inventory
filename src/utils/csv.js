import { effectivePrice } from '../components/calendar/calendarUtils'

// Shared by the Statistics page's date-range export and the Calendar page's
// export-what-you're-looking-at button — same row shape either way.
export const bookingsToCsvRows = (bookings) => {
  const headers = [
    'Date', 'Time', 'Guest Name', 'Guest Email', 'Guest Phone', 'Room Number',
    'Treatment', 'Pax', 'Therapist', 'Therapist 2', 'Room', 'Duration (min)', 'Price ($)', 'Discount',
    'Final Price ($)', 'Status', 'Notes',
  ]
  const rows = bookings.map((booking) => {
    const bookingDate = new Date(booking.start_time)
    const timeStr = bookingDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    const listPrice = booking.treatment?.price ?? ''
    const pax = booking.pax || 1
    const discountLabel = !booking.discount_type || !booking.discount_amount
      ? ''
      : booking.discount_type === 'percentage' ? `${booking.discount_amount}%` : booking.discount_amount
    const finalPrice = listPrice === '' ? '' : effectivePrice(listPrice, booking.discount_type, booking.discount_amount, pax)
    return [
      bookingDate.toLocaleDateString(),
      timeStr,
      booking.guest_name || '',
      booking.guest_email || '',
      booking.guest_phone || '',
      booking.room_number || '',
      booking.treatment?.name || '',
      pax,
      booking.therapist?.name || '',
      booking.booking_therapists?.[0]?.therapist?.name || '',
      booking.room?.name || '',
      booking.treatment?.duration || booking.duration || '',
      listPrice,
      discountLabel,
      finalPrice,
      booking.status || '',
      booking.notes || '',
    ]
  })
  return { headers, rows }
}

export const toCsvContent = (headers, rows) => [
  headers.join(','),
  ...rows.map((row) => row.map((cell) => {
    const cellString = String(cell).replace(/"/g, '""')
    return cellString.includes(',') || cellString.includes('"') || cellString.includes('\n')
      ? `"${cellString}"`
      : cellString
  }).join(',')),
].join('\n')

export const downloadCsv = (content, filename) => {
  const blob = new Blob([content], { type: 'text/csv;charset=utf-8;' })
  const link = document.createElement('a')
  const url = URL.createObjectURL(blob)
  link.setAttribute('href', url)
  link.setAttribute('download', filename)
  link.style.visibility = 'hidden'
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
}
