import { useState } from 'react'
import { FilePicker } from '../../components/FilePicker'
import { Badge, Button, Card, Dialog, EmptyState, Input, Notice, Select, Textarea, useToast } from '../../components/ui'
import { formatDate, formatGBP, todayISO } from '../../lib/dates'
import { arrears, statement } from '../../lib/rent'
import { rentIncreaseWarnings } from '../../lib/rules/england'
import { rpc } from '../../lib/supabase'
import type { DocumentRow, RentPayment } from '../../lib/types'
import { useProp } from './context'

const pence = (s: string) => Math.round(parseFloat(s.replace(/[£,\s]/g, '')) * 100)

export function RentTab() {
  const { tenancy, payments, rentChanges, events, property, refresh } = useProp()
  const toast = useToast()
  const [paying, setPaying] = useState(false)
  const [changing, setChanging] = useState(false)
  const [voiding, setVoiding] = useState<RentPayment | null>(null)
  if (!tenancy) return <EmptyState icon="pound" title="No tenancy yet">Add a tenancy to track rent.</EmptyState>
  const tPayments = payments.filter((p) => p.tenancy_id === tenancy.id)
  const tChanges = rentChanges.filter((c) => c.tenancy_id === tenancy.id)
  const asOf = tenancy.end_date && tenancy.end_date < todayISO() ? tenancy.end_date : todayISO()
  const a = arrears(tenancy, tChanges, tPayments, asOf)
  const rows = statement(tenancy, tChanges, tPayments, asOf).reverse()
  const voided = tPayments.filter((p) => p.voided_at)

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-4">
        <Card className="p-4"><p className="text-xs text-muted">Current rent</p><p className="mt-1 text-xl font-semibold">{formatGBP(a.currentRent)}</p><p className="text-xs text-muted">{tenancy.rent_frequency.replace('_', '-')}</p></Card>
        <Card className="p-4"><p className="text-xs text-muted">Due to date</p><p className="mt-1 text-xl font-semibold">{formatGBP(a.totalDue)}</p></Card>
        <Card className="p-4"><p className="text-xs text-muted">Received</p><p className="mt-1 text-xl font-semibold">{formatGBP(a.totalPaid)}</p></Card>
        <Card className={`p-4 ${a.balance > 0 ? 'border-bad/40' : ''}`}>
          <p className="text-xs text-muted">{a.balance >= 0 ? 'Balance owed' : 'In credit'}</p>
          <p className={`mt-1 text-xl font-semibold ${a.balance > 0 ? 'text-bad' : 'text-ok'}`}>{formatGBP(Math.abs(a.balance))}</p>
          {a.balance > 0 && <p className="text-xs text-muted">≈ {a.monthsOwed} months of rent</p>}
        </Card>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button icon="plus" onClick={() => setPaying(true)}>Record payment</Button>
        <Button variant="secondary" onClick={() => setChanging(true)}>Record rent change</Button>
      </div>
      <p className="text-xs text-muted">Schedule assumes rent is due in advance on each due date from {formatDate(tenancy.start_date)}. Every payment and change is a sealed ledger entry; mistakes are voided with a reason, never deleted.</p>

      {rows.length === 0 ? <EmptyState icon="pound" title="No rent due yet" /> : (
        <Card className="overflow-x-auto">
          <table className="w-full min-w-[520px] text-sm">
            <thead className="text-left text-xs text-muted"><tr className="border-b border-line">
              <th className="px-4 py-2.5 font-medium">Date</th><th className="px-4 py-2.5 font-medium">Entry</th>
              <th className="px-4 py-2.5 text-right font-medium">Due</th><th className="px-4 py-2.5 text-right font-medium">Paid</th>
              <th className="px-4 py-2.5 text-right font-medium">Balance</th><th className="px-2" />
            </tr></thead>
            <tbody className="divide-y divide-line">
              {rows.slice(0, 120).map((r, i) => (
                <tr key={i} className="hover:bg-surface-2">
                  <td className="whitespace-nowrap px-4 py-2.5">{formatDate(r.date)}</td>
                  <td className="px-4 py-2.5">{r.description}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums">{r.debit ? formatGBP(r.debit) : ''}</td>
                  <td className="px-4 py-2.5 text-right tabular-nums text-ok">{r.credit ? formatGBP(r.credit) : ''}</td>
                  <td className={`px-4 py-2.5 text-right tabular-nums ${r.balance > 0 ? 'text-bad' : ''}`}>{formatGBP(r.balance)}</td>
                  <td className="px-2">{r.paymentId && <button className="text-xs text-muted hover:text-bad" onClick={() => setVoiding(tPayments.find((p) => p.id === r.paymentId) ?? null)}>Void</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      )}
      {voided.length > 0 && (
        <div className="space-y-1 text-xs text-muted">
          <p className="font-medium">Voided entries (kept in the ledger)</p>
          {voided.map((p) => <p key={p.id}>{formatDate(p.paid_on)} · {formatGBP(p.amount_pence)} · {p.void_reason}</p>)}
        </div>
      )}

      <PaymentDialog open={paying} onClose={() => setPaying(false)} />
      <RentChangeDialog open={changing} onClose={() => setChanging(false)} lastEffective={tChanges.map((c) => c.effective_from).sort().pop() ?? null}
        noticeEvents={events.filter((e) => e.tenancy_id === tenancy.id && e.kind === 'notice_served' && e.data?.notice_type === 'form_4a').map((e) => e.occurred_at.slice(0, 10))} />
      <Dialog open={!!voiding} onClose={() => setVoiding(null)} title="Void payment entry" description="The original entry remains in the ledger, marked as voided with your reason."
        footer={<VoidFooter payment={voiding} onDone={() => { setVoiding(null); refresh(); toast('Payment entry voided') }} />}>
        {voiding && <p className="text-sm">{formatGBP(voiding.amount_pence)} received {formatDate(voiding.paid_on)}{voiding.reference ? ` (${voiding.reference})` : ''}</p>}
        <p className="mt-3 text-xs text-muted">Property: {property.address_line1}</p>
      </Dialog>
    </div>
  )
}

function VoidFooter({ payment, onDone }: { payment: RentPayment | null; onDone: () => void }) {
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const toast = useToast()
  return (
    <div className="flex w-full flex-col gap-2 sm:flex-row">
      <Input aria-label="Reason" placeholder="Reason, e.g. entered twice" value={reason} onChange={(e) => setReason(e.target.value)} className="flex-1" />
      <Button variant="danger" loading={busy} disabled={!reason.trim() || !payment} onClick={async () => {
        setBusy(true)
        try { await rpc('void_rent_payment', { p_payment: payment!.id, p_reason: reason.trim() }); onDone() } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
      }}>Void entry</Button>
    </div>
  )
}

function PaymentDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { tenancy, refresh } = useProp()
  const toast = useToast()
  const [amount, setAmount] = useState('')
  const [date, setDate] = useState(todayISO())
  const [method, setMethod] = useState('bank_transfer')
  const [ref, setRef] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    setError(null)
    const p = pence(amount)
    if (!Number.isFinite(p) || p <= 0) return setError('Enter the amount received')
    setBusy(true)
    try {
      await rpc('record_rent_payment', { p_tenancy: tenancy!.id, p_amount: p, p_paid_on: date, p_method: method, p_reference: ref })
      toast('Payment recorded')
      setAmount(''); setRef('')
      refresh()
      onClose()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={onClose} title="Record rent received"
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy}>Seal payment</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Amount (£)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder={tenancy ? (tenancy.rent_amount_pence / 100).toFixed(2) : ''} />
        <Input label="Date received" type="date" max={todayISO()} value={date} onChange={(e) => setDate(e.target.value)} />
        <Select label="Method" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="bank_transfer">Bank transfer</option><option value="standing_order">Standing order</option><option value="universal_credit">Universal Credit (direct)</option>
          <option value="card">Card</option><option value="cash">Cash</option><option value="other">Other</option>
        </Select>
        <Input label="Reference (optional)" value={ref} onChange={(e) => setRef(e.target.value)} maxLength={140} />
        {error && <div className="sm:col-span-2"><Notice tone="bad">{error}</Notice></div>}
      </div>
    </Dialog>
  )
}

function RentChangeDialog({ open, onClose, lastEffective, noticeEvents }: { open: boolean; onClose: () => void; lastEffective: string | null; noticeEvents: string[] }) {
  const { tenancy, property, refresh } = useProp()
  const toast = useToast()
  const [amount, setAmount] = useState('')
  const [effective, setEffective] = useState('')
  const [served, setServed] = useState(noticeEvents.sort().pop() ?? '')
  const [note, setNote] = useState('')
  const [docs, setDocs] = useState<DocumentRow[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!tenancy) return null
  const warnings = effective ? rentIncreaseWarnings({ tenancyStart: tenancy.start_date, lastIncreaseEffective: lastEffective, effectiveFrom: effective, noticeServedOn: served || null }) : []
  async function save() {
    setError(null)
    const p = pence(amount)
    if (!Number.isFinite(p) || p <= 0) return setError('Enter the new rent')
    if (!effective) return setError('Enter the date the new rent takes effect')
    setBusy(true)
    try {
      await rpc('add_rent_change', { p_tenancy: tenancy!.id, p_effective: effective, p_amount: p, p_note: [served ? `Form 4A served ${served}.` : '', note].filter(Boolean).join(' '), p_docs: docs.map((d) => d.id) })
      toast('Rent change recorded')
      refresh()
      onClose()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={onClose} title="Record a rent change" description="For increases under the section 13 process, attach the Form 4A you served." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy} disabled={uploading}>Seal rent change</Button></>}>
      <div className="space-y-4">
        <div className="grid gap-4 sm:grid-cols-3">
          <Input label="New rent (£)" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} />
          <Input label="Takes effect" type="date" min={tenancy.start_date} value={effective} onChange={(e) => setEffective(e.target.value)} />
          <Input label="Form 4A served on" type="date" value={served} onChange={(e) => setServed(e.target.value)} />
        </div>
        {warnings.length > 0 && <Notice tone="warn" title="Check before relying on this increase">{warnings.map((w) => <p key={w}>{w}</p>)}</Notice>}
        {effective && warnings.length === 0 && <Badge tone="ok" icon="check">No timing issues detected from the recorded dates</Badge>}
        <FilePicker target={{ propertyId: property.id, tenancyId: tenancy.id, category: 'notice' }} label="Attach the notice" onChange={(d, b) => { setDocs(d); setUploading(b) }} />
        <Textarea label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} />
        <p className="text-xs text-muted">Under the Renters’ Rights Act, increases generally use the section 13 process: Form 4A, at least two months’ notice, at most once a year. Tenants can challenge an increase at the First-tier Tribunal. See GOV.UK guidance.</p>
        {error && <Notice tone="bad">{error}</Notice>}
      </div>
    </Dialog>
  )
}
