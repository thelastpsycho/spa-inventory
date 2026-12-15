import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabaseClient'
import sakantiLogo from '../assets/sakanti-logo.svg'

const formatPrice = (price) =>
  Number(price).toLocaleString(undefined, { minimumFractionDigits: 0, maximumFractionDigits: 0 })

// Public, read-only guest treatment menu — no auth (see App.jsx: this route
// sits outside the /backoffice auth gate). Reads `treatments` as the
// Supabase `anon` role; see supabase/migrations/20261215100000_menu_public_read.sql
// for the RLS policy that allows it.
const Menu = () => {
  const [treatments, setTreatments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)

  useEffect(() => {
    const fetchTreatments = async () => {
      const { data, error: fetchError } = await supabase
        .from('treatments')
        .select('id, name, description, duration, price')
        .is('deleted_at', null)
        .eq('is_active', true)
        .order('name')
      if (fetchError) {
        setError(fetchError.message)
      } else {
        setTreatments(data)
      }
      setLoading(false)
    }
    fetchTreatments()
  }, [])

  return (
    <div className="min-h-screen bg-white">
      <header className="flex flex-col items-center gap-3 px-6 pt-10 pb-6">
        <img src={sakantiLogo} alt="Sakanti Spa" className="h-8" />
        <h1 className="text-sm font-medium tracking-[0.2em] uppercase text-gray-500">Treatment Menu</h1>
      </header>

      <main className="max-w-xl mx-auto px-6 pb-16">
        {loading && (
          <p className="text-center text-sm text-gray-400 py-12">Loading…</p>
        )}

        {error && (
          <p className="text-center text-sm text-red-600 py-12">
            Couldn't load the menu right now. Please ask our staff for a printed copy.
          </p>
        )}

        {!loading && !error && treatments.length === 0 && (
          <p className="text-center text-sm text-gray-400 py-12">No treatments available right now.</p>
        )}

        {!loading && !error && treatments.length > 0 && (
          <ul className="flex flex-col divide-y divide-gray-100">
            {treatments.map((t) => (
              <li key={t.id} className="py-5">
                <div className="flex items-baseline justify-between gap-4">
                  <h2 className="text-base font-semibold text-gray-900">{t.name}</h2>
                  <span className="flex-none text-sm font-semibold text-gray-900">
                    {formatPrice(t.price)}
                  </span>
                </div>
                <div className="mt-1 flex items-center gap-2 text-xs text-gray-500">
                  <span>{t.duration} min</span>
                </div>
                {t.description && (
                  <p className="mt-2 text-sm text-gray-600 leading-relaxed">{t.description}</p>
                )}
              </li>
            ))}
          </ul>
        )}
      </main>
    </div>
  )
}

export default Menu
