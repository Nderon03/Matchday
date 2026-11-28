import { lazy, Suspense, type ReactNode } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'
import { Spinner } from './components/ui'
import { AppShell } from './components/AppShell'
import { configured } from './lib/supabase'
import { useSession } from './lib/session'
import { Landing } from './pages/Landing'
import { AuthPage } from './pages/Auth'

const Dashboard = lazy(() => import('./pages/Dashboard'))
const NewProperty = lazy(() => import('./pages/NewProperty'))
const PropertyPage = lazy(() => import('./pages/Property'))
const Settings = lazy(() => import('./pages/Settings'))
const Admin = lazy(() => import('./pages/Admin'))
const Portal = lazy(() => import('./pages/Portal'))
const Verify = lazy(() => import('./pages/Verify'))
const Legal = lazy(() => import('./pages/Legal'))
const Pricing = lazy(() => import('./pages/Pricing'))

function Loading() {
  return <div className="grid min-h-[50dvh] place-items-center text-muted"><Spinner /></div>
}

function RequireAuth({ children }: { children: ReactNode }) {
  const { session, loading } = useSession()
  const loc = useLocation()
  if (loading) return <Loading />
  if (!session) return <Navigate to={`/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />
  return <>{children}</>
}

export function App() {
  if (!configured)
    return (
      <div className="mx-auto max-w-lg p-8">
        <h1 className="font-display text-2xl font-semibold">Letproof is not configured</h1>
        <p className="mt-2 text-muted">Set <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code> (see <code>.env.example</code> and the README), then rebuild.</p>
      </div>
    )
  return (
    <BrowserRouter>
      <Suspense fallback={<Loading />}>
        <Routes>
          <Route path="/" element={<Landing />} />
          <Route path="/pricing" element={<Pricing />} />
          <Route path="/login" element={<AuthPage mode="login" />} />
          <Route path="/signup" element={<AuthPage mode="signup" />} />
          <Route path="/reset" element={<AuthPage mode="reset" />} />
          <Route path="/update-password" element={<AuthPage mode="update" />} />
          <Route path="/portal/:token" element={<Portal />} />
          <Route path="/verify" element={<Verify />} />
          <Route path="/verify/:code" element={<Verify />} />
          <Route path="/legal/:doc" element={<Legal />} />
          <Route path="/app" element={<RequireAuth><AppShell /></RequireAuth>}>
            <Route index element={<Dashboard />} />
            <Route path="properties/new" element={<NewProperty />} />
            <Route path="p/:propertyId" element={<PropertyPage />} />
            <Route path="p/:propertyId/:tab" element={<PropertyPage />} />
            <Route path="settings" element={<Settings />} />
            <Route path="admin" element={<Admin />} />
          </Route>
          <Route path="*" element={<NotFound />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}

function NotFound() {
  return (
    <div className="mx-auto max-w-md p-10 text-center">
      <h1 className="font-display text-3xl font-semibold">Page not found</h1>
      <p className="mt-2 text-muted">The link may be wrong or out of date.</p>
      <a href="/" className="mt-6 inline-block text-brand underline">Go to the home page</a>
    </div>
  )
}
