// Privileged user-management actions that need the service_role key
// (auth.admin.createUser / auth.admin.updateUserById) and therefore can't
// run from the frontend, which only ever holds the anon/publishable key.
//
// Deploy with `supabase functions deploy admin-users`. SUPABASE_URL,
// SUPABASE_ANON_KEY and SUPABASE_SERVICE_ROLE_KEY are injected automatically
// by the Edge Functions runtime — no manual secrets setup needed.
//
// The caller's own permission (profiles.permissions.users.level === 'manage')
// is checked here, server-side, using a client scoped to their JWT (subject
// to the same RLS as the rest of the app) — the service-role client is only
// ever used for the two auth.admin calls below, never to read/check
// permissions.
import { createClient } from 'npm:@supabase/supabase-js@2'

const corsHeaders = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
}

const json = (body, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, 'Content-Type': 'application/json' },
  })

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const authHeader = req.headers.get('Authorization')
    if (!authHeader) throw new Error('Missing Authorization header')

    const supabaseUrl = Deno.env.get('SUPABASE_URL')
    const anonKey = Deno.env.get('SUPABASE_ANON_KEY')
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')

    const callerClient = createClient(supabaseUrl, anonKey, {
      global: { headers: { Authorization: authHeader } },
    })

    const {
      data: { user: caller },
      error: callerError,
    } = await callerClient.auth.getUser()
    if (callerError || !caller) throw new Error('Not authenticated')

    const { data: callerProfile, error: profileError } = await callerClient
      .from('profiles')
      .select('permissions')
      .eq('id', caller.id)
      .single()
    if (profileError) throw profileError

    if (callerProfile?.permissions?.users?.level !== 'manage') {
      return json({ error: 'You do not have permission to manage users' }, 403)
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey)
    const { action, ...payload } = await req.json()

    if (action === 'createUser') {
      const { name, email, password, role, permissions } = payload
      if (!name || !email || !password) throw new Error('name, email and password are required')
      if (password.length < 8) throw new Error('Password must be at least 8 characters')

      const { data: created, error: createError } = await adminClient.auth.admin.createUser({
        email,
        password,
        email_confirm: true,
        user_metadata: { name },
      })
      if (createError) throw createError

      // handle_new_user() already inserted a default-permissions profile row
      // via the auth.users trigger — overwrite it with what the admin chose.
      const { error: updateError } = await adminClient
        .from('profiles')
        .update({ name, role: role || 'staff', permissions: permissions || {} })
        .eq('id', created.user.id)
      if (updateError) throw updateError

      return json({ data: { id: created.user.id } })
    }

    if (action === 'resetPassword') {
      const { userId, password } = payload
      if (!userId || !password) throw new Error('userId and password are required')
      if (password.length < 8) throw new Error('Password must be at least 8 characters')

      const { error: resetError } = await adminClient.auth.admin.updateUserById(userId, { password })
      if (resetError) throw resetError

      return json({ data: { message: 'Password reset' } })
    }

    throw new Error(`Unknown action: ${action}`)
  } catch (error) {
    return json({ error: error.message }, 400)
  }
})
