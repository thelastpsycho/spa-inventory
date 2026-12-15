// Mirrors the `permissions` jsonb shape on `profiles`:
// { "<resource>": { "level": "none" | "view" | "manage" } }
export const RESOURCES = [
  { key: 'calendar', label: 'Calendar' },
  { key: 'therapists', label: 'Therapists' },
  { key: 'rooms', label: 'Rooms' },
  { key: 'treatments', label: 'Treatments' },
  { key: 'products', label: 'Inventory' },
  { key: 'statistics', label: 'Statistics' },
  { key: 'users', label: 'User Management' },
  { key: 'settings', label: 'Settings' },
]

const LEVEL_RANK = { none: 0, view: 1, manage: 2 }

export const getLevel = (user, resource) => user?.permissions?.[resource]?.level || 'none'

export const hasPermission = (user, resource, minLevel = 'view') =>
  LEVEL_RANK[getLevel(user, resource)] >= LEVEL_RANK[minLevel]
