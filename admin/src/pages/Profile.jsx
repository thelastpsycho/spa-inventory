import { useState } from 'react'
import { userAPI, authAPI } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { RESOURCES } from '../utils/permissions'
import AlertDialog from '../components/AlertDialog'

const LEVEL_LABEL = { none: 'No access', view: 'View', manage: 'Manage' }

const Profile = () => {
  const { user, refreshProfile } = useAuth()
  const [name, setName] = useState(user?.name || '')
  const [savingName, setSavingName] = useState(false)

  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [savingPassword, setSavingPassword] = useState(false)

  const [alert, setAlert] = useState({ isOpen: false, title: '', message: '', type: 'error' })

  const handleSaveName = async (e) => {
    e.preventDefault()
    setSavingName(true)
    try {
      await userAPI.update(user.id, { name })
      await refreshProfile()
      setAlert({ isOpen: true, title: 'Success', message: 'Name updated successfully', type: 'success' })
    } catch (error) {
      setAlert({
        isOpen: true,
        title: 'Error',
        message: 'Failed to update name: ' + (error.response?.data?.message || error.message),
        type: 'error',
      })
    } finally {
      setSavingName(false)
    }
  }

  const handleChangePassword = async (e) => {
    e.preventDefault()
    if (newPassword.length < 8) {
      setAlert({ isOpen: true, title: 'Error', message: 'Password must be at least 8 characters', type: 'error' })
      return
    }
    if (newPassword !== confirmPassword) {
      setAlert({ isOpen: true, title: 'Error', message: 'Passwords do not match', type: 'error' })
      return
    }
    setSavingPassword(true)
    try {
      await authAPI.updatePassword(newPassword)
      setNewPassword('')
      setConfirmPassword('')
      setAlert({ isOpen: true, title: 'Success', message: 'Password changed successfully', type: 'success' })
    } catch (error) {
      setAlert({
        isOpen: true,
        title: 'Error',
        message: 'Failed to change password: ' + (error.response?.data?.message || error.message),
        type: 'error',
      })
    } finally {
      setSavingPassword(false)
    }
  }

  return (
    <div className="space-y-8 max-w-2xl">
      <div className="bg-white border border-gray-200 rounded-xl p-8">
        <h1 className="text-2xl font-semibold text-brand-900">My Profile</h1>
        <p className="text-sm text-gray-500 mt-1">Manage your account details and password</p>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-8">
        <h2 className="text-base font-semibold text-brand-900 mb-4">Account</h2>
        <form onSubmit={handleSaveName} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Name</label>
            <input
              type="text"
              required
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-900 focus:border-transparent transition-colors"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Email</label>
            <input
              type="email"
              disabled
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-gray-50 text-gray-500"
              value={user?.email || ''}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Role</label>
            <input
              type="text"
              disabled
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm bg-gray-50 text-gray-500 capitalize"
              value={user?.role || ''}
            />
          </div>
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={savingName}
              className="px-4 py-2 bg-brand-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800 transition-colors disabled:opacity-50"
            >
              {savingName ? 'Saving…' : 'Save Changes'}
            </button>
          </div>
        </form>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-8">
        <h2 className="text-base font-semibold text-brand-900 mb-4">Change Password</h2>
        <form onSubmit={handleChangePassword} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">New password</label>
            <input
              type="password"
              required
              placeholder="Min 8 characters"
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-900 focus:border-transparent transition-colors"
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Confirm new password</label>
            <input
              type="password"
              required
              className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-900 focus:border-transparent transition-colors"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
            />
          </div>
          <div className="flex justify-end pt-2">
            <button
              type="submit"
              disabled={savingPassword}
              className="px-4 py-2 bg-brand-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800 transition-colors disabled:opacity-50"
            >
              {savingPassword ? 'Changing…' : 'Change Password'}
            </button>
          </div>
        </form>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl p-8">
        <h2 className="text-base font-semibold text-brand-900 mb-1">My Access</h2>
        <p className="text-sm text-gray-500 mb-4">
          Set by an admin or manager — contact them if you need something changed.
        </p>
        <div className="border border-gray-200 rounded-lg overflow-hidden">
          <table className="w-full text-sm">
            <tbody className="divide-y divide-gray-100">
              {RESOURCES.map((resource) => (
                <tr key={resource.key}>
                  <td className="px-4 py-2.5 text-gray-700">{resource.label}</td>
                  <td className="px-4 py-2.5 text-right text-gray-500">
                    {LEVEL_LABEL[user?.permissions?.[resource.key]?.level || 'none']}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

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

export default Profile
