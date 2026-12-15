import { Routes, Route, Navigate, useLocation } from 'react-router-dom'
import { useAuth } from './contexts/AuthContext'
import Login from './pages/Login'
import Register from './pages/Register'
import Dashboard from './pages/Dashboard'
import Calendar from './pages/Calendar'
import Products from './pages/Products'
import Statistics from './pages/Statistics'
import Users from './pages/Users'
import Settings from './pages/Settings'
import Profile from './pages/Profile'
import Layout from './components/Layout'
import Menu from './pages/Menu'

// Dashboard has no resource gate — it's the landing page for every
// authenticated user, even ones with no other permissions yet.
const RequirePermission = ({ resource, children }) => {
  const { can } = useAuth()
  return can(resource, 'view') ? children : <Navigate to="/backoffice" replace />
}

// Settings bundles several resources (opening hours, therapists, rooms,
// treatments) behind one route — any one of them being viewable is enough
// to reach the page; Settings.jsx itself only renders the tabs you can see.
const RequireAnyPermission = ({ resources, children }) => {
  const { can } = useAuth()
  return resources.some((r) => can(r, 'view')) ? children : <Navigate to="/backoffice" replace />
}

function App() {
  const { pathname } = useLocation()
  const { isAuthenticated, loading } = useAuth()

  // The guest menu has nothing to do with auth — render it before the
  // loading/auth gate below so a guest never waits on (or depends on) an
  // AuthContext session check that's only relevant to /backoffice.
  if (pathname.startsWith('/treatments')) {
    return <Menu />
  }

  if (loading) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="animate-spin rounded-full h-12 w-12 border-b-2 border-primary-600"></div>
      </div>
    )
  }

  return (
    <Routes>
      <Route path="/" element={<Navigate to="/backoffice" replace />} />

      <Route
        path="/backoffice/login"
        element={!isAuthenticated ? <Login /> : <Navigate to="/backoffice" />}
      />
      <Route
        path="/backoffice/register"
        element={!isAuthenticated ? <Register /> : <Navigate to="/backoffice" />}
      />
      <Route
        path="/backoffice"
        element={isAuthenticated ? <Layout /> : <Navigate to="/backoffice/login" />}
      >
        <Route index element={<Dashboard />} />
        <Route path="calendar" element={<RequirePermission resource="calendar"><Calendar /></RequirePermission>} />
        <Route path="products" element={<RequirePermission resource="products"><Products /></RequirePermission>} />
        <Route path="statistics" element={<RequirePermission resource="statistics"><Statistics /></RequirePermission>} />
        <Route path="users" element={<RequirePermission resource="users"><Users /></RequirePermission>} />
        <Route
          path="settings"
          element={
            <RequireAnyPermission resources={['settings', 'therapists', 'rooms', 'treatments']}>
              <Settings />
            </RequireAnyPermission>
          }
        />
        <Route path="profile" element={<Profile />} />
      </Route>

      <Route path="*" element={<Navigate to="/backoffice" replace />} />
    </Routes>
  )
}

export default App
