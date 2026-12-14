import { supabase } from '../lib/supabaseClient'

// Keep the old axios-shaped contract (`response.data`, thrown errors with
// `error.response.data.message`) so pages written against the Laravel API
// don't need to change their call sites.
const unwrap = ({ data, error }) => {
  if (error) {
    const err = new Error(error.message)
    err.response = { data: { message: error.message } }
    throw err
  }
  return { data }
}

// Postgres rejects '' for integer/numeric columns (Laravel's validator was
// more forgiving), so empty-string fields are dropped before hitting the DB.
const sanitize = (data) => {
  const clean = {}
  for (const [key, value] of Object.entries(data)) {
    if (value !== '' && value !== undefined) {
      clean[key] = value
    }
  }
  return clean
}

const BOOKING_SELECT =
  '*, treatment:treatments(*), therapist:therapists(*), room:rooms(*), booking_therapists(id, therapist_id, therapist:therapists(*))'

export const authAPI = {
  me: async () => {
    const { data: auth, error: authError } = await supabase.auth.getUser()
    if (authError || !auth?.user) {
      return unwrap({ data: null, error: authError || new Error('Not authenticated') })
    }
    const result = await supabase.from('profiles').select('*').eq('id', auth.user.id).single()
    return unwrap({
      data: result.data ? { ...result.data, email: auth.user.email } : null,
      error: result.error,
    })
  },
  updatePassword: async (password) => {
    const result = await supabase.auth.updateUser({ password })
    return unwrap(result)
  },
}

// Privileged actions that can't run with the anon key — proxied through the
// admin-users Edge Function, which holds the service_role key server-side.
const invokeAdminUsers = async (body) => {
  const { data, error } = await supabase.functions.invoke('admin-users', { body })
  if (error) {
    let message = error.message
    try {
      const details = await error.context?.json()
      if (details?.error) message = details.error
    } catch {
      // response body wasn't JSON (or already consumed) — fall back to error.message
    }
    const err = new Error(message)
    err.response = { data: { message } }
    throw err
  }
  if (data?.error) {
    const err = new Error(data.error)
    err.response = { data: { message: data.error } }
    throw err
  }
  return { data: data?.data }
}

export const adminUserAPI = {
  create: (payload) => invokeAdminUsers({ action: 'createUser', ...payload }),
  resetPassword: (userId, password) => invokeAdminUsers({ action: 'resetPassword', userId, password }),
}

export const bookingAPI = {
  getAll: async (params = {}) => {
    let query = supabase.from('bookings').select(BOOKING_SELECT).is('deleted_at', null)

    if (params.include_cancelled !== 'true') {
      query = query.neq('status', 'cancelled')
    }
    if (params.start && params.end) {
      const endOfDay = params.end.length === 10 ? `${params.end}T23:59:59` : params.end
      query = query.gte('start_time', params.start).lte('start_time', endOfDay)
    }
    if (params.therapist_id) query = query.eq('therapist_id', params.therapist_id)
    if (params.room_id) query = query.eq('room_id', params.room_id)
    if (params.treatment_id) query = query.eq('treatment_id', params.treatment_id)
    if (params.search) {
      query = query.or(
        `guest_name.ilike.%${params.search}%,guest_phone.ilike.%${params.search}%,guest_email.ilike.%${params.search}%,room_number.ilike.%${params.search}%`
      )
    }

    const result = await query.order('start_time')
    return unwrap(result)
  },
  get: async (id) => {
    const result = await supabase.from('bookings').select(BOOKING_SELECT).eq('id', id).single()
    return unwrap(result)
  },
  // A 2-pax booking needs a second therapist, which lives in its own table
  // (booking_therapists) rather than a bookings column — see
  // supabase/migrations/20261214070000_booking_pax.sql. therapist_id_2 is
  // pulled off the payload here and synced in a follow-up request once the
  // booking row (and, on create, its id) exists.
  create: async ({ therapist_id_2, ...data }) => {
    const result = await supabase
      .from('bookings')
      .insert(sanitize(data))
      .select(BOOKING_SELECT)
      .single()
    if (result.error) return unwrap(result)
    if (!therapist_id_2) return unwrap(result)

    const attach = await supabase
      .from('booking_therapists')
      .insert({ booking_id: result.data.id, therapist_id: therapist_id_2 })
    if (attach.error) {
      // The second therapist's slot conflicts — don't leave a phantom
      // booking behind holding the room/primary-therapist slot for a save
      // that, from the user's point of view, never succeeded.
      await supabase.from('bookings').delete().eq('id', result.data.id)
      return unwrap({ data: null, error: attach.error })
    }
    const refetched = await supabase.from('bookings').select(BOOKING_SELECT).eq('id', result.data.id).single()
    return unwrap(refetched)
  },
  update: async (id, { therapist_id_2, ...data }) => {
    const result = await supabase
      .from('bookings')
      .update(sanitize(data))
      .eq('id', id)
      .select(BOOKING_SELECT)
      .single()
    if (result.error) return unwrap(result)

    const clear = await supabase.from('booking_therapists').delete().eq('booking_id', id)
    if (clear.error) return unwrap({ data: null, error: clear.error })
    if (therapist_id_2) {
      const attach = await supabase
        .from('booking_therapists')
        .insert({ booking_id: id, therapist_id: therapist_id_2 })
      if (attach.error) return unwrap({ data: null, error: attach.error })
    }
    const refetched = await supabase.from('bookings').select(BOOKING_SELECT).eq('id', id).single()
    return unwrap(refetched)
  },
  delete: async (id) => {
    const result = await supabase.rpc('delete_booking', { p_booking_id: id })
    return unwrap({ data: { message: 'Booking deleted successfully' }, error: result.error })
  },
  checkConflicts: async (params) => {
    const result = await supabase.rpc('check_booking_conflicts', {
      p_therapist_id: params.therapist_id || null,
      p_room_id: params.room_id || null,
      p_start_time: params.start_time || null,
      p_end_time: params.end_time || null,
      p_exclude_booking_id: params.exclude_booking_id || null,
      p_therapist_id_2: params.therapist_id_2 || null,
    })
    const conflicts = result.data || []
    return unwrap({
      data: { has_conflicts: conflicts.length > 0, conflicts },
      error: result.error,
    })
  },
}

const BLOCK_SELECT = '*, room:rooms(*), therapist:therapists(*)'

export const blockAPI = {
  getAll: async (params = {}) => {
    let query = supabase.from('blocks').select(BLOCK_SELECT).is('deleted_at', null)
    if (params.start && params.end) {
      // overlap: block starts before the range ends AND ends after the range starts
      query = query.lt('start_time', params.end).gt('end_time', params.start)
    }
    const result = await query.order('start_time')
    return unwrap(result)
  },
  // One request, many rows — each row is one resource (room or therapist)
  // for one day/range, computed by the caller (see BlockModal).
  createBulk: async (rows) => {
    const result = await supabase.from('blocks').insert(rows.map(sanitize)).select(BLOCK_SELECT)
    return unwrap(result)
  },
  delete: async (id) => {
    const result = await supabase
      .from('blocks')
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
    return unwrap({ data: { message: 'Block removed' }, error: result.error })
  },
}

const makeResourceAPI = (table) => ({
  getAll: async () => {
    const result = await supabase
      .from(table)
      .select('*')
      .is('deleted_at', null)
      .eq('is_active', true)
      .order('created_at')
    return unwrap(result)
  },
  get: async (id) => {
    const result = await supabase.from(table).select('*').eq('id', id).single()
    return unwrap(result)
  },
  create: async (data) => {
    const result = await supabase.from(table).insert(sanitize(data)).select().single()
    return unwrap(result)
  },
  update: async (id, data) => {
    const result = await supabase.from(table).update(sanitize(data)).eq('id', id).select().single()
    return unwrap(result)
  },
  delete: async (id) => {
    const result = await supabase
      .from(table)
      .update({ deleted_at: new Date().toISOString() })
      .eq('id', id)
    return unwrap({ data: { message: 'Deleted successfully' }, error: result.error })
  },
})

export const therapistAPI = makeResourceAPI('therapists')
export const roomAPI = makeResourceAPI('rooms')
export const treatmentAPI = makeResourceAPI('treatments')

const productResourceAPI = makeResourceAPI('products')
export const productAPI = {
  ...productResourceAPI,
  getAll: async (params = {}) => {
    const result = await supabase
      .from('products')
      .select('*')
      .is('deleted_at', null)
      .eq('is_active', true)
      .order('created_at')
    const { data } = unwrap(result)
    if (params.low_stock === true || params.low_stock === 'true') {
      return { data: data.filter((p) => p.quantity <= p.reorder_level) }
    }
    return { data }
  },
}

export const userAPI = {
  getAll: async () => {
    const result = await supabase.from('profiles').select('*').order('created_at')
    return unwrap(result)
  },
  update: async (id, data) => {
    const result = await supabase.from('profiles').update(sanitize(data)).eq('id', id).select().single()
    return unwrap(result)
  },
}

export const statisticsAPI = {
  get: async (params = {}) => {
    const result = await supabase.rpc('get_statistics', {
      p_start_date: params.start_date || null,
      p_end_date: params.end_date || null,
    })
    return unwrap(result)
  },
}

export const businessHoursAPI = {
  getAll: async () => {
    const result = await supabase.from('business_hours').select('*').order('day_of_week')
    return unwrap(result)
  },
  update: async (dayOfWeek, data) => {
    const result = await supabase
      .from('business_hours')
      .update(sanitize(data))
      .eq('day_of_week', dayOfWeek)
      .select()
      .single()
    return unwrap(result)
  },
}
