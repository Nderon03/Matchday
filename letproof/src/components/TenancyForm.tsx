import { useState, type FormEvent } from 'react'
import { rpc } from '../lib/supabase'
import type { Tenancy } from '../lib/types'
import { Icon } from './icons'
import { Button, Input, Notice, Select } from './ui'

const pence = (s: string) => Math.round(parseFloat(s.replace(/[£,\s]/g, '')) * 100)

export function TenancyForm({ propertyId, onDone, onCancel, cancelLabel = 'Cancel' }: { propertyId: string; onDone: (t: Tenancy) => void; onCancel: () => void; cancelLabel?: string }) {
  const [tenants, setTenants] = useState([{ full_name: '', email: '' }])
  const [f, setF] = useState({ start: '', end: '', rent: '', freq: 'monthly', deposit: '', depositReceived: '', scheme: 'dps' })
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (k: keyof typeof f, v: string) => setF((s) => ({ ...s, [k]: v }))

  async function submit(e: FormEvent) {
    e.preventDefault()
    setError(null)
    const rent = pence(f.rent)
    const deposit = f.deposit ? pence(f.deposit) : 0
    if (!Number.isFinite(rent) || rent <= 0) return setError('Enter the rent amount')
    if (deposit && !f.depositReceived) return setError('Enter the date you received the deposit (needed for the 30-day deadline)')
    const names = tenants.filter((t) => t.full_name.trim())
    if (!names.length) return setError('Add at least one tenant')
    setBusy(true)
    try {
      const t = await rpc<Tenancy>('create_tenancy', {
        p_property: propertyId, p_label: '', p_start: f.start, p_end: f.end || null, p_rent_pence: rent, p_frequency: f.freq,
        p_due_day: Number(f.start.slice(8, 10)) || 1, p_deposit_pence: deposit, p_deposit_received: deposit ? f.depositReceived : null,
        p_deposit_scheme: deposit ? f.scheme : null, p_tenants: names,
      })
      onDone(t)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <form onSubmit={submit} className="space-y-5">
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Tenancy start date" type="date" value={f.start} onChange={(e) => set('start', e.target.value)} required />
        <Input label="End date (if fixed or ended)" type="date" value={f.end} onChange={(e) => set('end', e.target.value)} min={f.start} hint="Leave blank for a periodic tenancy" />
        <Input label="Rent (£)" inputMode="decimal" placeholder="950.00" value={f.rent} onChange={(e) => set('rent', e.target.value)} required />
        <Select label="Rent is due" value={f.freq} onChange={(e) => set('freq', e.target.value)} hint="In advance, from the start date">
          <option value="monthly">Monthly</option><option value="four_weekly">Every four weeks</option><option value="fortnightly">Fortnightly</option><option value="weekly">Weekly</option>
        </Select>
        <Input label="Deposit (£, optional)" inputMode="decimal" placeholder="1,000.00" value={f.deposit} onChange={(e) => set('deposit', e.target.value)} />
        {f.deposit && <>
          <Input label="Date deposit received" type="date" value={f.depositReceived} onChange={(e) => set('depositReceived', e.target.value)} />
          <Select label="Deposit scheme" value={f.scheme} onChange={(e) => set('scheme', e.target.value)}>
            <option value="dps">Deposit Protection Service (DPS)</option><option value="mydeposits">mydeposits</option><option value="tds">Tenancy Deposit Scheme (TDS)</option>
          </Select>
        </>}
      </div>
      <div className="space-y-2">
        <p className="text-sm font-medium">Tenants</p>
        {tenants.map((t, i) => (
          <div key={i} className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
            <Input aria-label={`Tenant ${i + 1} name`} placeholder="Full name" value={t.full_name} onChange={(e) => setTenants((ts) => ts.map((x, j) => (j === i ? { ...x, full_name: e.target.value } : x)))} maxLength={120} />
            <Input aria-label={`Tenant ${i + 1} email`} placeholder="Email (optional)" type="email" value={t.email} onChange={(e) => setTenants((ts) => ts.map((x, j) => (j === i ? { ...x, email: e.target.value } : x)))} />
            {tenants.length > 1 ? (
              <Button type="button" variant="ghost" aria-label="Remove tenant" onClick={() => setTenants((ts) => ts.filter((_, j) => j !== i))}><Icon name="x" className="size-4" /></Button>
            ) : <span />}
          </div>
        ))}
        <Button type="button" variant="secondary" size="sm" icon="plus" onClick={() => setTenants((ts) => [...ts, { full_name: '', email: '' }])}>Add another tenant</Button>
        <p className="text-xs text-muted">Tenants choose their name when they use the portal, so their reports are attributed to them.</p>
      </div>
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="ghost" onClick={onCancel}>{cancelLabel}</Button>
        <Button type="submit" loading={busy}>Save tenancy</Button>
      </div>
    </form>
  )
}
