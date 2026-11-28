import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useNavigate } from 'react-router'
import { TenancyForm } from '../../components/TenancyForm'
import { Button, Card, Checkbox, Dialog, Input, Notice, Select, Textarea, useToast } from '../../components/ui'
import { formatDate, formatGBP, todayISO } from '../../lib/dates'
import { api, rpc, supabase } from '../../lib/supabase'
import { useProp } from './context'

export function PropertySettingsTab() {
  const { property: p, tenancy, tenancies, tenants, refresh } = useProp()
  const toast = useToast()
  const nav = useNavigate()
  const qc = useQueryClient()
  const [f, setF] = useState({ nickname: p.nickname, has_gas: p.has_gas, has_combustion_appliance: p.has_combustion_appliance, storeys: p.storeys, is_licensable_hmo: p.is_licensable_hmo, selective_licence_area: p.selective_licence_area })
  const [saving, setSaving] = useState(false)
  const [addingTenancy, setAddingTenancy] = useState(false)
  const [ending, setEnding] = useState(false)
  const [endDate, setEndDate] = useState(todayISO())
  const [endNote, setEndNote] = useState('')
  const [deposit, setDeposit] = useState(false)
  const [dep, setDep] = useState({ amount: tenancy ? String(tenancy.deposit_amount_pence / 100) : '', received: tenancy?.deposit_received_on ?? '', scheme: tenancy?.deposit_scheme ?? 'dps' })
  const [erasing, setErasing] = useState(false)
  const [confirm, setConfirm] = useState('')
  const [busy, setBusy] = useState(false)

  async function save() {
    setSaving(true)
    const { error } = await supabase.from('properties').update(f).eq('id', p.id)
    setSaving(false)
    if (error) return toast(error.message, 'bad')
    toast('Property details saved')
    refresh()
  }

  async function archive() {
    const { error } = await supabase.from('properties').update({ archived_at: p.archived_at ? null : new Date().toISOString() }).eq('id', p.id)
    if (error) return toast(error.message.replace(/^PROPERTY_LIMIT:\s*/, 'Plan limit: '), 'bad')
    toast(p.archived_at ? 'Property restored' : 'Property archived. Its ledger is kept.')
    qc.invalidateQueries({ queryKey: ['workspace'] })
    refresh()
  }

  async function erase() {
    setBusy(true)
    try {
      await api('erase-property', { property_id: p.id, confirm })
      toast('Property and its records erased')
      qc.invalidateQueries()
      nav('/app')
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }

  return (
    <div className="space-y-6">
      <Card className="p-5">
        <h3 className="font-semibold">Tenancies</h3>
        <ul className="mt-3 space-y-2 text-sm">
          {tenancies.map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 py-2">
              <span>{tenants.filter((x) => x.tenancy_id === t.id).map((x) => x.full_name).join(', ')} · {formatDate(t.start_date)}{t.end_date ? ` to ${formatDate(t.end_date)}` : ''} · {formatGBP(t.rent_amount_pence)} {t.rent_frequency.replace('_', '-')}</span>
              <span className="text-xs capitalize text-muted">{t.status}</span>
            </li>
          ))}
          {tenancies.length === 0 && <li className="text-muted">No tenancies yet.</li>}
        </ul>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" icon="plus" onClick={() => setAddingTenancy(true)}>Add tenancy</Button>
          {tenancy && tenancy.status !== 'ended' && <>
            <Button size="sm" variant="secondary" onClick={() => setDeposit(true)}>Update deposit details</Button>
            <Button size="sm" variant="secondary" onClick={() => setEnding(true)}>End this tenancy</Button>
          </>}
        </div>
      </Card>

      <Card className="p-5">
        <h3 className="font-semibold">Property details</h3>
        <p className="mt-1 text-xs text-muted">The address sealed in the first ledger entry cannot change. These settings decide which compliance checks apply.</p>
        <div className="mt-4 grid gap-4 sm:grid-cols-2">
          <Input label="Nickname" value={f.nickname} onChange={(e) => setF({ ...f, nickname: e.target.value })} maxLength={80} />
          <Input label="Storeys with living accommodation" type="number" min={1} max={20} value={f.storeys} onChange={(e) => setF({ ...f, storeys: Number(e.target.value) })} />
          <Checkbox label="Gas supply or gas appliances" checked={f.has_gas} onChange={(v) => setF({ ...f, has_gas: v })} />
          <Checkbox label="Fixed combustion appliance" checked={f.has_combustion_appliance} onChange={(v) => setF({ ...f, has_combustion_appliance: v })} />
          <Checkbox label="Licensable HMO" checked={f.is_licensable_hmo} onChange={(v) => setF({ ...f, is_licensable_hmo: v })} />
          <Checkbox label="Selective licensing area" checked={f.selective_licence_area} onChange={(v) => setF({ ...f, selective_licence_area: v })} />
        </div>
        <div className="mt-4 flex justify-end"><Button onClick={save} loading={saving}>Save details</Button></div>
      </Card>

      <Card className="p-5">
        <h3 className="font-semibold">Archive or erase</h3>
        <p className="mt-1 text-sm text-muted">Archiving hides the property and frees a plan slot; the ledger is kept and can be restored. Erasing permanently deletes the ledger, all files and bundles, which cannot be undone and means the evidence no longer exists.</p>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button variant="secondary" icon="archive" onClick={archive}>{p.archived_at ? 'Restore property' : 'Archive property'}</Button>
          <Button variant="danger" icon="trash" onClick={() => setErasing(true)}>Erase permanently</Button>
        </div>
      </Card>

      <Dialog open={addingTenancy} onClose={() => setAddingTenancy(false)} title="Add a tenancy" wide>
        <TenancyForm propertyId={p.id} onDone={() => { setAddingTenancy(false); refresh(); toast('Tenancy recorded') }} onCancel={() => setAddingTenancy(false)} />
      </Dialog>

      <Dialog open={ending} onClose={() => setEnding(false)} title="End tenancy"
        footer={<><Button variant="ghost" onClick={() => setEnding(false)}>Cancel</Button><Button loading={busy} onClick={async () => {
          setBusy(true)
          try { await rpc('end_tenancy', { p_tenancy: tenancy!.id, p_end: endDate, p_note: endNote }); setEnding(false); refresh(); toast('Tenancy ended') } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
        }}>Seal end of tenancy</Button></>}>
        <div className="space-y-4">
          <Input label="End date" type="date" min={tenancy?.start_date} value={endDate} onChange={(e) => setEndDate(e.target.value)} />
          <Textarea label="How it ended (optional)" value={endNote} onChange={(e) => setEndNote(e.target.value)} placeholder="e.g. Tenant gave notice on …; keys returned on …" />
          <Notice tone="info">Record a check-out inspection with photos before you build a deposit bundle.</Notice>
        </div>
      </Dialog>

      <Dialog open={deposit} onClose={() => setDeposit(false)} title="Deposit details"
        footer={<><Button variant="ghost" onClick={() => setDeposit(false)}>Cancel</Button><Button loading={busy} onClick={async () => {
          setBusy(true)
          try {
            await rpc('update_deposit', { p_tenancy: tenancy!.id, p_amount: Math.round(parseFloat(dep.amount || '0') * 100), p_received: dep.received || null, p_scheme: dep.scheme, p_note: '' })
            setDeposit(false); refresh(); toast('Deposit details sealed')
          } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
        }}>Save</Button></>}>
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Amount (£)" inputMode="decimal" value={dep.amount} onChange={(e) => setDep({ ...dep, amount: e.target.value })} />
          <Input label="Date received" type="date" value={dep.received} onChange={(e) => setDep({ ...dep, received: e.target.value })} />
          <Select label="Scheme" value={dep.scheme} onChange={(e) => setDep({ ...dep, scheme: e.target.value as typeof dep.scheme })}>
            <option value="dps">DPS</option><option value="mydeposits">mydeposits</option><option value="tds">TDS</option><option value="none">Not yet protected</option>
          </Select>
        </div>
      </Dialog>

      <Dialog open={erasing} onClose={() => setErasing(false)} title="Erase this property permanently?"
        footer={<><Button variant="ghost" onClick={() => setErasing(false)}>Keep it</Button><Button variant="danger" loading={busy} disabled={confirm.trim().toUpperCase() !== p.postcode} onClick={erase}>Erase everything</Button></>}>
        <div className="space-y-4">
          <Notice tone="bad">This deletes {p.ledger_head_seq} sealed entries and every file. Previously exported bundles will no longer verify online. Consider archiving instead.</Notice>
          <Input label={`Type the postcode (${p.postcode}) to confirm`} value={confirm} onChange={(e) => setConfirm(e.target.value)} />
        </div>
      </Dialog>
    </div>
  )
}
