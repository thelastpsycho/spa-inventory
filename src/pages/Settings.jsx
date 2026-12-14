import { useState, useEffect } from 'react'
import { businessHoursAPI } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import AlertDialog from '../components/AlertDialog'
import Therapists from './Therapists'
import Rooms from './Rooms'
import Treatments from './Treatments'

const DAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

const TABS = [
  { id: 'hours', label: 'Opening Hours', resource: 'settings' },
  { id: 'therapists', label: 'Therapists', resource: 'therapists' },
  { id: 'rooms', label: 'Rooms', resource: 'rooms' },
  { id: 'treatments', label: 'Treatments', resource: 'treatments' },
]

const OpeningHours = () => {
  const { can } = useAuth()
  const canManage = can('settings', 'manage')
  const [hours, setHours] = useState([])
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [alert, setAlert] = useState({ isOpen: false, title: '', message: '', type: 'error' })

  useEffect(() => {
    businessHoursAPI.getAll()
      .then((res) => setHours(res.data.sort((a, b) => a.day_of_week - b.day_of_week)))
      .catch((error) => console.error('Error fetching business hours:', error))
      .finally(() => setLoading(false))
  }, [])

  const updateDay = (dayOfWeek, patch) => {
    setHours((rows) => rows.map((r) => (r.day_of_week === dayOfWeek ? { ...r, ...patch } : r)))
  }

  const handleSave = async () => {
    setSaving(true)
    try {
      await Promise.all(
        hours.map((r) =>
          businessHoursAPI.update(r.day_of_week, {
            is_closed: r.is_closed,
            open_time: r.open_time,
            close_time: r.close_time,
          })
        )
      )
      setAlert({ isOpen: true, title: 'Success', message: 'Opening hours updated', type: 'success' })
    } catch (error) {
      setAlert({
        isOpen: true,
        title: 'Error',
        message: 'Failed to save opening hours: ' + (error.response?.data?.message || error.message),
        type: 'error',
      })
    } finally {
      setSaving(false)
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center items-center h-64">
        <div className="animate-spin rounded-full h-10 w-10 border-2 border-gray-100 border-t-gray-900" />
      </div>
    )
  }

  return (
    <div className="bg-white border border-gray-200 rounded-xl p-8">
      <h2 className="text-base font-semibold text-brand-900 mb-1">Opening Hours</h2>
      <p className="text-sm text-gray-500 mb-6">
        {canManage
          ? 'Bookings outside these hours are rejected automatically — this is enforced in the database, not just the calendar UI.'
          : "You don't have permission to change opening hours."}
      </p>

      <div className="border border-gray-200 rounded-lg overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="bg-gray-50 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
              <th className="px-4 py-2.5">Day</th>
              <th className="px-4 py-2.5">Closed</th>
              <th className="px-4 py-2.5">Open</th>
              <th className="px-4 py-2.5">Close</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {hours.map((r) => (
              <tr key={r.day_of_week}>
                <td className="px-4 py-3 font-medium text-gray-900">{DAY_LABELS[r.day_of_week]}</td>
                <td className="px-4 py-3">
                  <input
                    type="checkbox"
                    disabled={!canManage}
                    checked={r.is_closed}
                    onChange={(e) => updateDay(r.day_of_week, { is_closed: e.target.checked })}
                    className="h-4 w-4 text-brand-900 focus:ring-2 focus:ring-brand-900 border-gray-300 rounded disabled:opacity-50"
                  />
                </td>
                <td className="px-4 py-3">
                  <input
                    type="time"
                    disabled={!canManage || r.is_closed}
                    value={r.open_time?.slice(0, 5) || ''}
                    onChange={(e) => updateDay(r.day_of_week, { open_time: e.target.value })}
                    className="h-9 px-2.5 border border-gray-200 rounded-lg text-sm text-gray-900 disabled:bg-gray-50 disabled:text-gray-400"
                  />
                </td>
                <td className="px-4 py-3">
                  <input
                    type="time"
                    disabled={!canManage || r.is_closed}
                    value={r.close_time?.slice(0, 5) || ''}
                    onChange={(e) => updateDay(r.day_of_week, { close_time: e.target.value })}
                    className="h-9 px-2.5 border border-gray-200 rounded-lg text-sm text-gray-900 disabled:bg-gray-50 disabled:text-gray-400"
                  />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {canManage && (
        <div className="flex justify-end pt-5">
          <button
            type="button"
            onClick={handleSave}
            disabled={saving}
            className="h-11 px-5 bg-gray-900 text-white rounded-lg text-sm font-semibold hover:bg-gray-800 disabled:opacity-50 transition-colors"
          >
            {saving ? 'Saving…' : 'Save Changes'}
          </button>
        </div>
      )}

      <AlertDialog
        isOpen={alert.isOpen}
        title={alert.title}
        message={alert.message}
        type={alert.type}
        onClose={() => setAlert({ isOpen: false, title: '', message: '', type: 'error' })}
      />
    </div>
  )
}

const Settings = () => {
  const { can } = useAuth()
  const visibleTabs = TABS.filter((t) => can(t.resource, 'view'))
  const [active, setActive] = useState(null)
  const currentTab = visibleTabs.find((t) => t.id === active)?.id || visibleTabs[0]?.id

  if (visibleTabs.length === 0) {
    return (
      <div className="text-center py-16">
        <p className="text-sm font-medium text-gray-900">No access</p>
        <p className="mt-1 text-sm text-gray-500">You don't have permission to view any settings.</p>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <div className="bg-white border border-gray-200 rounded-xl p-8">
        <h1 className="text-2xl font-semibold text-brand-900">Settings</h1>
        <p className="text-sm text-gray-500 mt-1">Opening hours, therapists, rooms, and treatments</p>
      </div>

      <div role="tablist" aria-label="Settings sections" className="flex bg-gray-100 rounded-lg p-1 gap-0.5 w-fit">
        {visibleTabs.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={currentTab === t.id}
            onClick={() => setActive(t.id)}
            className={`px-4 py-2 text-sm rounded-md transition-colors ${
              currentTab === t.id ? 'bg-white text-gray-900 font-semibold shadow-sm' : 'text-gray-600 font-medium hover:text-gray-900'
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {currentTab === 'hours' && <OpeningHours />}
      {currentTab === 'therapists' && <Therapists />}
      {currentTab === 'rooms' && <Rooms />}
      {currentTab === 'treatments' && <Treatments />}
    </div>
  )
}

export default Settings
