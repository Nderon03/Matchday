import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router'
import { Badge, Button, Card, Checkbox, Dialog, Input, Notice, PageHeader, Select, useToast } from '../components/ui'
import { formatDate } from '../lib/dates'
import { PLAN_INFO, useProfile, useServerConfig, useSession, useWorkspace } from '../lib/session'
import { api, supabase } from '../lib/supabase'
import { PLANS } from './Pricing'

export default function Settings() {
  const { session } = useSession()
  const { data: profile } = useProfile()
  const { data: ws, refetch: refetchWs } = useWorkspace()
  const { data: cfg } = useServerConfig()
  const qc = useQueryClient()
  const toast = useToast()
  const nav = useNavigate()
  const [params, setParams] = useSearchParams()
  const [name, setName] = useState('')
  const [wsName, setWsName] = useState('')
  const [reminders, setReminders] = useState(true)
  const [saving, setSaving] = useState(false)
  const [theme, setTheme] = useState(() => { try { return localStorage.getItem('letproof.theme') ?? 'system' } catch { return 'system' } })
  const [deleting, setDeleting] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState<string | null>(null)
  const [interval, setInterval] = useState<'month' | 'year'>('month')

  useEffect(() => { if (profile) { setName(profile.full_name); setReminders(profile.reminder_emails) } }, [profile])
  useEffect(() => { if (ws) setWsName(ws.workspace.name) }, [ws])
  useEffect(() => {
    const b = params.get('billing')
    if (b === 'success') { toast('Payment received. Your plan will update in a moment.'); setTimeout(() => refetchWs(), 2500) }
    if (b === 'cancelled') toast('Checkout cancelled', 'info')
    if (b) { params.delete('billing'); setParams(params, { replace: true }) }
  }, [params, setParams, toast, refetchWs])

  function applyTheme(t: string) {
    setTheme(t)
    try {
      if (t === 'system') { localStorage.removeItem('letproof.theme'); delete document.documentElement.dataset.theme }
      else { localStorage.setItem('letproof.theme', t); document.documentElement.dataset.theme = t }
    } catch { /* ignore */ }
  }

  async function save() {
    setSaving(true)
    const a = await supabase.from('profiles').update({ full_name: name.trim(), reminder_emails: reminders }).eq('id', session!.user.id)
    const b = ws?.role === 'owner' ? await supabase.from('workspaces').update({ name: wsName.trim() || 'My properties' }).eq('id', ws.workspace.id) : { error: null }
    setSaving(false)
    if (a.error || b.error) return toast((a.error ?? b.error)!.message, 'bad')
    qc.invalidateQueries({ queryKey: ['profile'] })
    qc.invalidateQueries({ queryKey: ['workspace'] })
    toast('Settings saved')
  }

  async function checkout(kind: 'plan' | 'bundle_pass', plan?: 'landlord' | 'portfolio') {
    setBusy(kind + (plan ?? ''))
    try { const { url } = await api<{ url: string }>('billing-checkout', { kind, plan, interval }); location.href = url } catch (e) { toast((e as Error).message, 'bad'); setBusy(null) }
  }
  async function portal() {
    setBusy('portal')
    try { const { url } = await api<{ url: string }>('billing-portal', {}); location.href = url } catch (e) { toast((e as Error).message, 'bad'); setBusy(null) }
  }

  const w = ws?.workspace
  const hasSub = !!w?.stripe_subscription_id && ['active', 'trialing', 'past_due'].includes(w.subscription_status ?? '')

  return (
    <>
      <PageHeader title="Settings" />
      <div className="space-y-6">
        <Card className="p-5">
          <h2 className="font-semibold">Account</h2>
          <div className="mt-4 grid gap-4 sm:grid-cols-2">
            <Input label="Your name" value={name} onChange={(e) => setName(e.target.value)} maxLength={120} hint="Shown on entries you record" />
            <Input label="Email" value={session?.user.email ?? ''} disabled />
            {ws?.role === 'owner' && <Input label="Landlord or business name" value={wsName} onChange={(e) => setWsName(e.target.value)} maxLength={120} hint="Shown to tenants in their portal" />}
            <Select label="Appearance" value={theme} onChange={(e) => applyTheme(e.target.value)}>
              <option value="system">Match device</option><option value="light">Light</option><option value="dark">Dark</option>
            </Select>
            <div className="sm:col-span-2">
              <Checkbox label="Weekly reminder email" hint={cfg?.email ? 'A summary of overdue and upcoming items, at most once a week' : 'Email is not configured on this deployment yet'} checked={reminders} onChange={setReminders} />
            </div>
          </div>
          <div className="mt-4 flex justify-end"><Button onClick={save} loading={saving}>Save</Button></div>
        </Card>

        <Card className="p-5">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-semibold">Plan</h2>
            {w && <Badge tone="brand">{w.comped ? 'Complimentary' : PLAN_INFO[w.plan].name}</Badge>}
            {w?.subscription_status && <Badge tone={w.subscription_status === 'active' ? 'ok' : 'warn'}>{w.subscription_status.replace('_', ' ')}</Badge>}
          </div>
          {w && (
            <p className="mt-2 text-sm text-muted">
              {ws.active_properties} of {w.property_quota} active properties used · {w.bundle_credits} bundle pass{w.bundle_credits === 1 ? '' : 'es'}
              {w.current_period_end ? ` · renews ${formatDate(w.current_period_end)}` : ''}
            </p>
          )}
          {!cfg?.billing ? (
            <div className="mt-4"><Notice tone="info">Payments are not switched on for this deployment yet. Everything on the free plan works fully; an administrator can upgrade accounts from the admin dashboard.</Notice></div>
          ) : ws?.role !== 'owner' ? (
            <p className="mt-3 text-sm text-muted">Only the account owner can change the plan.</p>
          ) : hasSub ? (
            <div className="mt-4"><Button variant="secondary" loading={busy === 'portal'} onClick={portal}>Manage billing, change plan or cancel</Button></div>
          ) : (
            <div className="mt-4 space-y-4">
              <Select aria-label="Billing period" value={interval} onChange={(e) => setInterval(e.target.value as 'month' | 'year')} className="w-auto">
                <option value="month">Pay monthly</option><option value="year">Pay yearly (2 months free)</option>
              </Select>
              <div className="grid gap-3 sm:grid-cols-3">
                {PLANS.filter((p) => p.key === 'landlord' || p.key === 'portfolio').map((p) => (
                  <div key={p.key} className="rounded-xl border border-line p-4">
                    <p className="font-medium">{p.name}</p>
                    <p className="text-2xl font-semibold">{interval === 'month' ? p.monthly : p.yearly}<span className="text-sm font-normal text-muted">{interval === 'month' ? '/month' : '/year'}</span></p>
                    <p className="mt-1 text-xs text-muted">{p.summary}</p>
                    <Button className="mt-3 w-full" size="sm" loading={busy === 'plan' + p.key} disabled={!cfg.prices[`${p.key}_${interval === 'month' ? 'monthly' : 'yearly'}`]} onClick={() => checkout('plan', p.key as 'landlord' | 'portfolio')}>Choose {p.name}</Button>
                  </div>
                ))}
                <div className="rounded-xl border border-line p-4">
                  <p className="font-medium">Bundle pass</p>
                  <p className="text-2xl font-semibold">£29<span className="text-sm font-normal text-muted"> once</span></p>
                  <p className="mt-1 text-xs text-muted">One verifiable evidence bundle on the free plan.</p>
                  <Button className="mt-3 w-full" size="sm" variant="secondary" loading={busy === 'bundle_pass'} disabled={!cfg.prices.bundle_pass} onClick={() => checkout('bundle_pass')}>Buy a pass</Button>
                </div>
              </div>
              <p className="text-xs text-muted">Prices include VAT where applicable. Cancel any time; your records stay readable and verifiable on the free plan.</p>
            </div>
          )}
        </Card>

        <Card className="p-5">
          <h2 className="font-semibold">Your data</h2>
          <p className="mt-1 text-sm text-muted">You can export any tenancy as a bundle at any time. Deleting your account permanently erases every property ledger, file and bundle you own. Bundles you have already exported will no longer verify online.</p>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="secondary" onClick={async () => { await supabase.auth.signOut({ scope: 'global' }); nav('/') }}>Sign out everywhere</Button>
            <Button variant="danger" onClick={() => setDeleting(true)}>Delete account</Button>
          </div>
        </Card>
      </div>

      <Dialog open={deleting} onClose={() => setDeleting(false)} title="Delete your account?"
        footer={<><Button variant="ghost" onClick={() => setDeleting(false)}>Cancel</Button><Button variant="danger" loading={busy === 'delete'} disabled={confirm.trim().toLowerCase() !== (session?.user.email ?? '').toLowerCase()} onClick={async () => {
          setBusy('delete')
          try { await api('delete-account', { confirm }); await supabase.auth.signOut(); nav('/') } catch (e) { toast((e as Error).message, 'bad'); setBusy(null) }
        }}>Delete everything</Button></>}>
        <div className="space-y-4">
          <Notice tone="bad">This cannot be undone. Export any bundles you need first. If you have a subscription, cancel it in billing first.</Notice>
          <Input label="Type your email address to confirm" value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
      </Dialog>
    </>
  )
}
