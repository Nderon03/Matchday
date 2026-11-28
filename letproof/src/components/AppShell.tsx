import { NavLink, Outlet, useNavigate } from 'react-router'
import { PLAN_INFO, useProfile, useWorkspace } from '../lib/session'
import { supabase } from '../lib/supabase'
import { Icon, Logo, type IconName } from './icons'
import { cx } from './ui'

const NAV: { to: string; label: string; icon: IconName; end?: boolean }[] = [
  { to: '/app', label: 'Overview', icon: 'home', end: true },
  { to: '/app/properties/new', label: 'Add property', icon: 'plus' },
  { to: '/app/settings', label: 'Settings', icon: 'settings' },
]

export function AppShell() {
  const nav = useNavigate()
  const { data: profile } = useProfile()
  const { data: ws } = useWorkspace()
  const items = profile?.is_admin ? [...NAV, { to: '/app/admin', label: 'Admin', icon: 'chart' as IconName }] : NAV

  return (
    <div className="min-h-dvh lg:grid lg:grid-cols-[248px_1fr]">
      <aside className="sticky top-0 hidden h-dvh flex-col border-r border-line bg-surface px-4 py-5 lg:flex">
        <NavLink to="/app" className="px-2"><Logo /></NavLink>
        <nav className="mt-8 space-y-1">
          {items.map((i) => (
            <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cx('flex h-10 items-center gap-3 rounded-xl px-3 text-sm font-medium transition-colors', isActive ? 'bg-brand-soft text-brand' : 'text-muted hover:bg-surface-2 hover:text-ink')}>
              <Icon name={i.icon} className="size-[18px]" />
              {i.label}
            </NavLink>
          ))}
        </nav>
        <div className="mt-auto space-y-3">
          {ws && (
            <div className="rounded-xl bg-surface-2 p-3 text-xs">
              <p className="font-medium text-ink">{ws.workspace.name}</p>
              <p className="mt-0.5 text-muted">{ws.workspace.comped ? 'Complimentary' : PLAN_INFO[ws.workspace.plan].name} plan · {ws.active_properties}/{ws.workspace.property_quota} properties</p>
            </div>
          )}
          <button onClick={async () => { await supabase.auth.signOut(); nav('/') }} className="flex h-10 w-full items-center gap-3 rounded-xl px-3 text-sm font-medium text-muted hover:bg-surface-2 hover:text-ink">
            <Icon name="logout" className="size-[18px]" /> Sign out
          </button>
        </div>
      </aside>

      <header className="sticky top-0 z-30 flex h-14 items-center justify-between border-b border-line bg-bg/90 px-4 backdrop-blur lg:hidden">
        <NavLink to="/app"><Logo /></NavLink>
        <NavLink to="/app/settings" aria-label="Settings" className="grid size-10 place-items-center rounded-xl text-muted hover:bg-surface-2"><Icon name="settings" /></NavLink>
      </header>

      <main className="mx-auto w-full max-w-5xl px-4 pb-28 pt-6 sm:px-6 lg:pb-12 lg:pt-10">
        <Outlet />
      </main>

      <nav className="fixed inset-x-0 bottom-0 z-30 grid grid-cols-3 border-t border-line bg-surface/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden" aria-label="Main">
        {items.slice(0, 3).map((i) => (
          <NavLink key={i.to} to={i.to} end={i.end} className={({ isActive }) => cx('flex h-16 flex-col items-center justify-center gap-1 text-[11px] font-medium', isActive ? 'text-brand' : 'text-muted')}>
            <Icon name={i.icon} />
            {i.label}
          </NavLink>
        ))}
      </nav>
    </div>
  )
}
