import { useState, useEffect } from 'react'
import { userAPI, adminUserAPI } from '../services/api'
import { useAuth } from '../contexts/AuthContext'
import { RESOURCES } from '../utils/permissions'
import AlertDialog from '../components/AlertDialog'

const LEVELS = [
  { value: 'none', label: 'None' },
  { value: 'view', label: 'View' },
  { value: 'manage', label: 'Manage' },
]

const buildPermissionsState = (permissions = {}) => {
  const state = {}
  for (const resource of RESOURCES) {
    state[resource.key] = permissions?.[resource.key]?.level || 'none'
  }
  return state
}

const permissionsToPayload = (state) => {
  const payload = {}
  for (const [resource, level] of Object.entries(state)) {
    payload[resource] = { level }
  }
  return payload
}

const permissionSummary = (permissions = {}) => {
  const granted = RESOURCES.filter((r) => (permissions?.[r.key]?.level || 'none') !== 'none')
  return granted.length === 0 ? 'No access' : `${granted.length} of ${RESOURCES.length} resources`
}

const PermissionMatrix = ({ permissions, onChange, disabled, lockedKeys = [] }) => (
  <div className="border border-gray-200 rounded-lg overflow-hidden">
    <table className="w-full text-sm">
      <thead>
        <tr className="bg-gray-50 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
          <th className="px-4 py-2">Resource</th>
          {LEVELS.map((lvl) => (
            <th key={lvl.value} className="px-4 py-2 text-center">
              {lvl.label}
            </th>
          ))}
        </tr>
      </thead>
      <tbody className="divide-y divide-gray-100">
        {RESOURCES.map((resource) => {
          const rowLocked = disabled || lockedKeys.includes(resource.key)
          return (
            <tr key={resource.key}>
              <td className="px-4 py-2 text-gray-700">{resource.label}</td>
              {LEVELS.map((lvl) => (
                <td key={lvl.value} className="px-4 py-2 text-center">
                  <input
                    type="radio"
                    name={`perm-${resource.key}`}
                    disabled={rowLocked}
                    checked={permissions[resource.key] === lvl.value}
                    onChange={() => onChange(resource.key, lvl.value)}
                    className="h-4 w-4 text-brand-900 focus:ring-2 focus:ring-brand-900 border-gray-300 disabled:opacity-50"
                  />
                </td>
              ))}
            </tr>
          )
        })}
      </tbody>
    </table>
  </div>
)

const Users = () => {
  const { user: currentUser, can } = useAuth()
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [showModal, setShowModal] = useState(false)
  const [editingUser, setEditingUser] = useState(null)
  const [showCreateModal, setShowCreateModal] = useState(false)
  const [alert, setAlert] = useState({ isOpen: false, title: '', message: '', type: 'error' })
  const canManage = can('users', 'manage')

  useEffect(() => {
    fetchUsers()
  }, [])

  const fetchUsers = async () => {
    try {
      const response = await userAPI.getAll()
      setUsers(response.data)
    } catch (error) {
      console.error('Error fetching users:', error)
    } finally {
      setLoading(false)
    }
  }

  const handleSave = async (formData) => {
    try {
      await userAPI.update(editingUser.id, formData)
      await fetchUsers()
      setShowModal(false)
      setEditingUser(null)
      setAlert({ isOpen: true, title: 'Success', message: 'User updated successfully', type: 'success' })
    } catch (error) {
      setAlert({
        isOpen: true,
        title: 'Error',
        message: 'Failed to update user: ' + (error.response?.data?.message || error.message),
        type: 'error',
      })
    }
  }

  const handleCreate = async (formData) => {
    try {
      await adminUserAPI.create(formData)
      await fetchUsers()
      setShowCreateModal(false)
      setAlert({ isOpen: true, title: 'Success', message: 'User created successfully', type: 'success' })
    } catch (error) {
      setAlert({
        isOpen: true,
        title: 'Error',
        message: 'Failed to create user: ' + (error.response?.data?.message || error.message),
        type: 'error',
      })
    }
  }

  const handleResetPassword = async (userId, password) => {
    try {
      await adminUserAPI.resetPassword(userId, password)
      setAlert({ isOpen: true, title: 'Success', message: 'Password reset successfully', type: 'success' })
      return true
    } catch (error) {
      setAlert({
        isOpen: true,
        title: 'Error',
        message: 'Failed to reset password: ' + (error.response?.data?.message || error.message),
        type: 'error',
      })
      return false
    }
  }

  if (loading) {
    return (
      <div className="flex justify-center items-center h-96">
        <div className="animate-spin rounded-full h-12 w-12 border-2 border-gray-200 border-t-brand-900"></div>
      </div>
    )
  }

  return (
    <div className="space-y-8">
      <div className="bg-white border border-gray-200 rounded-xl p-8">
        <div className="flex items-center justify-between">
          <div>
            <h1 className="text-2xl font-semibold text-brand-900">Users</h1>
            <p className="text-sm text-gray-500 mt-1">
              {canManage
                ? 'Manage team roles and what each person can access'
                : "View team roles and access (you don't have permission to edit)"}
            </p>
          </div>
          {canManage && (
            <button
              onClick={() => setShowCreateModal(true)}
              className="px-5 py-2.5 bg-brand-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800 transition-colors flex items-center shadow-sm"
            >
              <svg className="w-4 h-4 mr-2" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 6v6m0 0v6m0-6h6m-6 0H6" />
              </svg>
              Create User
            </button>
          )}
        </div>
      </div>

      <div className="bg-white border border-gray-200 rounded-xl overflow-hidden">
        <table className="w-full text-sm">
          <thead>
            <tr className="border-b border-gray-200 text-left text-xs font-medium text-gray-500 uppercase tracking-wide">
              <th className="px-6 py-3">Name</th>
              <th className="px-6 py-3">Email</th>
              <th className="px-6 py-3">Role</th>
              <th className="px-6 py-3">Permissions</th>
              <th className="px-6 py-3">Status</th>
              <th className="px-6 py-3 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {users.map((u) => (
              <tr key={u.id} className="hover:bg-gray-50 transition-colors">
                <td className="px-6 py-4 font-medium text-brand-900">
                  {u.name}
                  {u.id === currentUser?.id && (
                    <span className="ml-2 text-xs font-normal text-gray-400">(you)</span>
                  )}
                </td>
                <td className="px-6 py-4 text-gray-600">{u.email || '—'}</td>
                <td className="px-6 py-4 text-gray-600 capitalize">{u.role}</td>
                <td className="px-6 py-4 text-gray-600">{permissionSummary(u.permissions)}</td>
                <td className="px-6 py-4">
                  <span
                    className={`px-2.5 py-1 rounded-full text-xs font-medium ${
                      u.is_active ? 'bg-green-50 text-green-700' : 'bg-gray-100 text-gray-500'
                    }`}
                  >
                    {u.is_active ? 'Active' : 'Inactive'}
                  </span>
                </td>
                <td className="px-6 py-4 text-right">
                  <button
                    onClick={() => {
                      setEditingUser(u)
                      setShowModal(true)
                    }}
                    className="px-3 py-1.5 text-sm font-medium text-gray-600 hover:text-brand-900 hover:bg-gray-50 rounded-lg transition-all"
                  >
                    {canManage ? 'Edit' : 'View'}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {showModal && editingUser && (
        <UserModal
          targetUser={editingUser}
          isSelf={editingUser.id === currentUser?.id}
          readOnly={!canManage}
          onSave={handleSave}
          onResetPassword={canManage ? handleResetPassword : null}
          onClose={() => {
            setShowModal(false)
            setEditingUser(null)
          }}
        />
      )}

      {showCreateModal && (
        <CreateUserModal onSave={handleCreate} onClose={() => setShowCreateModal(false)} />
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

const UserModal = ({ targetUser, isSelf, readOnly, onSave, onResetPassword, onClose }) => {
  const [name, setName] = useState(targetUser.name || '')
  const [role, setRole] = useState(targetUser.role || '')
  const [isActive, setIsActive] = useState(targetUser.is_active ?? true)
  const [permissions, setPermissions] = useState(buildPermissionsState(targetUser.permissions))

  const [showResetPassword, setShowResetPassword] = useState(false)
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [resetError, setResetError] = useState('')
  const [resetting, setResetting] = useState(false)

  // Editing your own account: lock the controls that could lock you out.
  const lockStatusToggle = readOnly || isSelf
  const lockUsersPermission = readOnly || isSelf

  const handleSubmit = (e) => {
    e.preventDefault()
    if (readOnly) return
    onSave({
      name,
      role,
      is_active: isActive,
      permissions: permissionsToPayload(permissions),
    })
  }

  const handleResetSubmit = async (e) => {
    e.preventDefault()
    setResetError('')
    if (newPassword.length < 8) {
      setResetError('Password must be at least 8 characters')
      return
    }
    if (newPassword !== confirmPassword) {
      setResetError('Passwords do not match')
      return
    }
    setResetting(true)
    const success = await onResetPassword(targetUser.id, newPassword)
    setResetting(false)
    if (success) {
      setShowResetPassword(false)
      setNewPassword('')
      setConfirmPassword('')
    }
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-lg shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 className="text-lg font-semibold text-brand-900">
            {readOnly ? 'View User' : 'Edit User'}
          </h2>
          <p className="text-sm text-gray-600 mt-1">{targetUser.email}</p>
        </div>

        <div className="p-6">
          <form onSubmit={handleSubmit} className="space-y-5">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Name</label>
              <input
                type="text"
                required
                disabled={readOnly}
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-900 focus:border-transparent transition-colors disabled:bg-gray-50 disabled:text-gray-500"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Role label</label>
              <input
                type="text"
                required
                disabled={readOnly}
                placeholder="e.g. Admin, Manager, Therapist"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-900 focus:border-transparent transition-colors disabled:bg-gray-50 disabled:text-gray-500"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              />
              <p className="text-xs text-gray-400 mt-1">
                A free-text label for display only — actual access is controlled by the permissions below.
              </p>
            </div>

            <div className="flex items-center">
              <input
                type="checkbox"
                id="is_active"
                checked={isActive}
                disabled={lockStatusToggle}
                onChange={(e) => setIsActive(e.target.checked)}
                className="h-4 w-4 text-brand-900 focus:ring-2 focus:ring-brand-900 border-gray-300 rounded disabled:opacity-50"
              />
              <label htmlFor="is_active" className="ml-2 block text-sm font-medium text-gray-900">
                Active account
              </label>
              {isSelf && <span className="ml-2 text-xs text-gray-400">(can't deactivate yourself)</span>}
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Permissions</label>
              <PermissionMatrix
                permissions={permissions}
                onChange={(resource, level) => setPermissions((prev) => ({ ...prev, [resource]: level }))}
                disabled={readOnly}
                lockedKeys={lockUsersPermission ? ['users'] : []}
              />
              {isSelf && (
                <p className="text-xs text-gray-400 mt-1">
                  Your own User Management permission is locked so you can't lock yourself out.
                </p>
              )}
            </div>

            {onResetPassword && (
              <div className="pt-4 border-t border-gray-200">
                {!showResetPassword ? (
                  <button
                    type="button"
                    onClick={() => setShowResetPassword(true)}
                    className="text-sm font-medium text-gray-600 hover:text-brand-900"
                  >
                    Reset password…
                  </button>
                ) : (
                  <div className="space-y-3">
                    <label className="block text-sm font-medium text-gray-700">Reset password</label>
                    {resetError && <p className="text-sm text-red-600">{resetError}</p>}
                    <input
                      type="password"
                      placeholder="New password (min 8 characters)"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-900 focus:border-transparent transition-colors"
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                    />
                    <input
                      type="password"
                      placeholder="Confirm new password"
                      className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-900 focus:border-transparent transition-colors"
                      value={confirmPassword}
                      onChange={(e) => setConfirmPassword(e.target.value)}
                    />
                    <div className="flex items-center space-x-3">
                      <button
                        type="button"
                        onClick={handleResetSubmit}
                        disabled={resetting}
                        className="px-4 py-2 bg-gray-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800 transition-colors disabled:opacity-50"
                      >
                        {resetting ? 'Setting…' : 'Set Password'}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setShowResetPassword(false)
                          setNewPassword('')
                          setConfirmPassword('')
                          setResetError('')
                        }}
                        className="text-sm font-medium text-gray-500 hover:text-gray-700"
                      >
                        Cancel
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            <div className="flex justify-end space-x-3 pt-4 border-t border-gray-200">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 border border-gray-300 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50 transition-colors"
              >
                {readOnly ? 'Close' : 'Cancel'}
              </button>
              {!readOnly && (
                <button
                  type="submit"
                  className="px-4 py-2 bg-brand-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800 transition-colors"
                >
                  Save Changes
                </button>
              )}
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

const CreateUserModal = ({ onSave, onClose }) => {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [role, setRole] = useState('staff')
  const [permissions, setPermissions] = useState(buildPermissionsState())
  const [error, setError] = useState('')
  const [saving, setSaving] = useState(false)

  const handleSubmit = async (e) => {
    e.preventDefault()
    setError('')
    if (password.length < 8) {
      setError('Password must be at least 8 characters')
      return
    }
    setSaving(true)
    await onSave({ name, email, password, role, permissions: permissionsToPayload(permissions) })
    setSaving(false)
  }

  return (
    <div className="fixed inset-0 bg-black/50 flex items-center justify-center p-4 z-50">
      <div className="bg-white rounded-lg shadow-xl max-w-lg w-full max-h-[90vh] overflow-y-auto">
        <div className="border-b border-gray-200 px-6 py-4">
          <h2 className="text-lg font-semibold text-brand-900">Create User</h2>
          <p className="text-sm text-gray-600 mt-1">
            Account is created and active immediately with the password you set below.
          </p>
        </div>

        <div className="p-6">
          <form onSubmit={handleSubmit} className="space-y-5">
            {error && <p className="text-sm text-red-600">{error}</p>}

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
                required
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-900 focus:border-transparent transition-colors"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Temporary password</label>
              <input
                type="password"
                required
                placeholder="Min 8 characters"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-900 focus:border-transparent transition-colors"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-1.5">Role label</label>
              <input
                type="text"
                required
                placeholder="e.g. Admin, Manager, Therapist"
                className="w-full px-3 py-2 border border-gray-300 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-brand-900 focus:border-transparent transition-colors"
                value={role}
                onChange={(e) => setRole(e.target.value)}
              />
            </div>

            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Permissions</label>
              <PermissionMatrix
                permissions={permissions}
                onChange={(resource, level) => setPermissions((prev) => ({ ...prev, [resource]: level }))}
              />
            </div>

            <div className="flex justify-end space-x-3 pt-4 border-t border-gray-200">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 border border-gray-300 text-gray-700 rounded-lg text-sm font-medium hover:bg-gray-50 transition-colors"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="px-4 py-2 bg-brand-900 text-white rounded-lg text-sm font-medium hover:bg-gray-800 transition-colors disabled:opacity-50"
              >
                {saving ? 'Creating…' : 'Create User'}
              </button>
            </div>
          </form>
        </div>
      </div>
    </div>
  )
}

export default Users
