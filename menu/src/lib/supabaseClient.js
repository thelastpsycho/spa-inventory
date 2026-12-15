import { createClient } from '@supabase/supabase-js'

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL
const supabaseKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY

if (!supabaseUrl || !supabaseKey) {
  throw new Error('Missing VITE_SUPABASE_URL or VITE_SUPABASE_PUBLISHABLE_KEY environment variables')
}

// This app never signs a user in — it reads as the `anon` role, so it only
// ever sees what RLS explicitly grants to anon (see the
// "menu_public_read_treatments" policy in supabase/migrations).
export const supabase = createClient(supabaseUrl, supabaseKey)
