import { useState } from 'react'
import { FilePicker } from '../../components/FilePicker'
import { Icon } from '../../components/icons'
import { RuleBadge } from '../../components/rules'
import { Badge, Button, Card, Dialog, EmptyState, Input, Notice, Select, Textarea, useToast } from '../../components/ui'
import { addMonths, todayISO } from '../../lib/dates'
import { DELIVERY_PURPOSES, RULES_REVIEWED_ON, type RuleResult } from '../../lib/rules/england'
import { useServerConfig } from '../../lib/session'
import { api, rpc } from '../../lib/supabase'
import type { DocumentRow } from '../../lib/types'
import { useProp } from './context'

type Suggestion = {
  certificate_type: string; issue_or_inspection_date: string | null; expiry_or_next_due_date: string | null; reference: string | null
  epc_band: string | null; overall_result: string; defects_noted: string[]; confidence: string; notes: string; engineer_or_assessor: string | null
}

function RecordDialog({ rule, onClose }: { rule: RuleResult | null; onClose: () => void }) {
  const { property, tenancy, refresh } = useProp()
  const { data: cfg } = useServerConfig()
  const toast = useToast()
  const [done, setDone] = useState(todayISO())
  const [expires, setExpires] = useState('')
  const [expiryTouched, setExpiryTouched] = useState(false)
  const [reference, setReference] = useState('')
  const [band, setBand] = useState('')
  const [notes, setNotes] = useState('')
  const [doc, setDoc] = useState<DocumentRow | null>(null)
  const [uploading, setUploading] = useState(false)
  const [ai, setAi] = useState<Suggestion | null>(null)
  const [reading, setReading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!rule) return null
  const validity = rule.recordAs?.validityMonths ?? null
  const autoExpiry = validity && done ? addMonths(done, validity) : ''
  const shownExpiry = expiryTouched ? expires : autoExpiry

  async function read() {
    if (!doc) return
    setReading(true)
    setError(null)
    try {
      const r = await api<{ suggestion: Suggestion }>('extract-certificate', { document_id: doc.id })
      const s = r.suggestion
      setAi(s)
      if (s.issue_or_inspection_date) setDone(s.issue_or_inspection_date)
      if (s.expiry_or_next_due_date) { setExpires(s.expiry_or_next_due_date); setExpiryTouched(true) }
      if (s.reference) setReference(s.reference)
      if (s.epc_band) setBand(s.epc_band)
      if (s.defects_noted.length) setNotes(`Defects noted: ${s.defects_noted.join('; ')}`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setReading(false)
    }
  }

  async function save() {
    setError(null)
    if (!done) return setError('Enter the date')
    if (done > todayISO()) return setError('The date cannot be in the future')
    setBusy(true)
    try {
      await rpc('record_compliance', {
        p_property: property.id, p_tenancy: rule!.scope === 'tenancy' ? tenancy?.id ?? rule!.tenancyId : null, p_rule: rule!.key.replace(/_copy$/, ''),
        p_title: `${rule!.title} recorded`, p_done: done, p_expires: rule!.recordAs?.asksExpiry ? shownExpiry || null : null, p_reference: reference,
        p_details: { ...(band ? { band } : {}), ...(notes ? { notes } : {}), ...(ai ? { ai_suggestion: ai, confirmed_by_landlord: true } : {}) },
        p_document: doc?.id ?? null, p_ai: !!ai,
      })
      toast('Compliance record sealed')
      refresh()
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const aiOk = doc && ['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(doc.mime_type)
  return (
    <Dialog open onClose={onClose} title={rule.recordAs?.label ?? 'Record'} description={rule.title} wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy} disabled={uploading}>Seal record</Button></>}>
      <div className="space-y-4">
        <FilePicker target={{ propertyId: property.id, tenancyId: rule.scope === 'tenancy' ? tenancy?.id ?? null : null, category: 'certificate' }}
          label="Attach the certificate or evidence" onChange={(d, b) => { setDoc(d[d.length - 1] ?? null); setUploading(b) }} />
        {cfg?.ai && aiOk && (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-surface-2 p-3">
            <Button size="sm" variant="secondary" icon="sparkle" onClick={read} loading={reading}>Read certificate with AI</Button>
            <span className="text-xs text-muted">Suggests dates and reference from the document. You must check them.</span>
          </div>
        )}
        {ai && (
          <Notice tone={ai.confidence === 'high' ? 'info' : 'warn'} title={`AI suggestion (${ai.confidence} confidence): check every field against the certificate`}>
            Detected: {ai.certificate_type.replace('_', ' ')}{ai.overall_result !== 'not_stated' ? ` · result ${ai.overall_result}` : ''}{ai.engineer_or_assessor ? ` · ${ai.engineer_or_assessor}` : ''}. {ai.notes}
          </Notice>
        )}
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Date of check / issue" type="date" max={todayISO()} value={done} onChange={(e) => setDone(e.target.value)} />
          {rule.recordAs?.asksExpiry && (
            <Input label="Expires / next due" type="date" value={shownExpiry} min={done} onChange={(e) => { setExpires(e.target.value); setExpiryTouched(true) }}
              hint={validity ? `Defaults to ${validity >= 12 ? `${validity / 12} year${validity === 12 ? '' : 's'}` : `${validity} months`} from the check date. Use the date on the certificate if it differs.` : 'Leave blank if there is no expiry'} />
          )}
          <Input label="Reference (optional)" value={reference} onChange={(e) => setReference(e.target.value)} maxLength={140} placeholder="Certificate or registration number" />
          {rule.recordAs?.asksBand && (
            <Select label="EPC rating" value={band} onChange={(e) => setBand(e.target.value)}>
              <option value="">Select</option>{['A', 'B', 'C', 'D', 'E', 'F', 'G'].map((b) => <option key={b}>{b}</option>)}
            </Select>
          )}
        </div>
        <Textarea label="Notes (optional)" value={notes} onChange={(e) => setNotes(e.target.value)} rows={3} maxLength={2000} />
        {error && <Notice tone="bad">{error}</Notice>}
      </div>
    </Dialog>
  )
}

export function DeliveryDialog({ open, onClose, preset }: { open: boolean; onClose: () => void; preset?: { rule?: string | null; documentId?: string | null; purpose?: string } }) {
  const { property, tenancy, documents, refresh } = useProp()
  const toast = useToast()
  const [docId, setDocId] = useState(preset?.documentId ?? '')
  const [purpose, setPurpose] = useState(preset?.purpose ?? DELIVERY_PURPOSES.find((p) => p.rule === preset?.rule)?.label ?? DELIVERY_PURPOSES[0].label)
  const [method, setMethod] = useState('portal')
  const [when, setWhen] = useState('')
  const [note, setNote] = useState('')
  const [newDocs, setNewDocs] = useState<DocumentRow[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  if (!open) return null
  if (!tenancy) return <Dialog open onClose={onClose} title="Deliver a document"><Notice tone="warn">Add a tenancy first.</Notice></Dialog>
  const all = [...newDocs, ...documents.filter((d) => !newDocs.some((n) => n.id === d.id))]
  const chosen = docId || newDocs[0]?.id || ''
  const rule = DELIVERY_PURPOSES.find((p) => p.label === purpose)?.rule ?? preset?.rule ?? null

  async function save() {
    setError(null)
    if (!chosen) return setError('Choose or upload the document')
    if (method !== 'portal' && !when) return setError('Say when it was delivered')
    setBusy(true)
    try {
      await rpc('create_delivery', {
        p_tenancy: tenancy!.id, p_document: chosen, p_purpose: purpose, p_rule: rule, p_method: method,
        p_declared: method === 'portal' ? null : new Date(when).toISOString(), p_note: note,
      })
      toast(method === 'portal' ? 'Shared in the tenant portal' : 'Delivery recorded')
      refresh()
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <Dialog open onClose={onClose} title="Give a document to the tenant" description="Records exactly which file (by fingerprint) was given, how and when." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy} disabled={uploading}>{method === 'portal' ? 'Share in portal' : 'Seal delivery record'}</Button></>}>
      <div className="space-y-4">
        <Select label="What is it?" value={purpose} onChange={(e) => setPurpose(e.target.value)}>
          {DELIVERY_PURPOSES.map((p) => <option key={p.label}>{p.label}</option>)}
        </Select>
        <Select label="Document" value={chosen} onChange={(e) => setDocId(e.target.value)}>
          <option value="">Choose a file…</option>
          {all.map((d) => <option key={d.id} value={d.id}>{d.original_filename}</option>)}
        </Select>
        <FilePicker target={{ propertyId: property.id, tenancyId: tenancy.id, category: 'notice' }} label="Or upload it now"
          onChange={(d, b) => { setNewDocs(d); setUploading(b); if (d.length) setDocId(d[d.length - 1].id) }} />
        <Select label="How" value={method} onChange={(e) => setMethod(e.target.value)}>
          <option value="portal">Through the tenant portal (recommended)</option>
          <option value="email">I emailed it</option><option value="post">I posted it</option><option value="hand">I handed it over</option><option value="other">Other</option>
        </Select>
        {method === 'portal' ? (
          <Notice tone="info">The tenant sees it in their portal. Letproof records when it was made available, when it was first opened and when the tenant confirms receipt. Share the portal link with your tenant if you have not already.</Notice>
        ) : (
          <>
            <Input label="When it was delivered" type="datetime-local" value={when} onChange={(e) => setWhen(e.target.value)} />
            <Notice tone="warn">For email, post or hand delivery Letproof records your declaration and the exact file. Keep proof of postage, a sent email or a signed receipt and attach it to the timeline.</Notice>
          </>
        )}
        <Textarea label="Note (optional)" value={note} onChange={(e) => setNote(e.target.value)} rows={2} maxLength={2000} />
        {error && <Notice tone="bad">{error}</Notice>}
      </div>
    </Dialog>
  )
}

function Row({ r, setRecording, setDelivering }: { r: RuleResult; setRecording: (r: RuleResult) => void; setDelivering: (r: RuleResult) => void }) {
  return (
    <li className="p-4">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="font-medium">{r.title}</h3>
            <RuleBadge state={r.state} />
            {r.verify && <Badge tone="info">Check guidance</Badge>}
          </div>
          <p className="mt-1 text-sm">{r.headline}</p>
          {r.detail && <p className="mt-1 text-sm text-muted">{r.detail}</p>}
          {r.delivery && r.delivery.state !== 'recorded' && !r.key.endsWith('_copy') && (
            <p className="mt-1 text-xs text-warn">Delivery to tenant not yet recorded</p>
          )}
          <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1">
            {r.sources.map((s) => (
              <a key={s.url} href={s.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-xs text-brand hover:underline">
                {s.label}<Icon name="external" className="size-3" />
              </a>
            ))}
          </div>
        </div>
        <div className="flex gap-2">
          {r.delivery && r.delivery.state !== 'recorded' && (
            <Button size="sm" variant="secondary" icon="send" onClick={() => setDelivering(r)}>Give to tenant</Button>
          )}
          {r.recordAs && !r.key.endsWith('_copy') && (
            <Button size="sm" variant={r.state === 'ok' ? 'secondary' : 'primary'} onClick={() => setRecording(r)}>{r.state === 'ok' ? 'Record newer' : 'Record'}</Button>
          )}
        </div>
      </div>
    </li>
  )
}

export function ComplianceTab() {
  const { rules, tenancy, tenancyTenants } = useProp()
  const [recording, setRecording] = useState<RuleResult | null>(null)
  const [delivering, setDelivering] = useState<RuleResult | null>(null)
  const propertyRules = rules.filter((r) => r.scope === 'property')
  const tenancyRules = rules.filter((r) => r.scope === 'tenancy' && r.tenancyId === tenancy?.id)

  return (
    <div className="space-y-6">
      <Notice tone="info">
        These checks summarise landlord obligations in England from the linked official sources (last reviewed {RULES_REVIEWED_ON}). They help you keep records; they are not legal advice and may not cover every situation.
      </Notice>
      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">Property</h2>
        <Card><ul className="divide-y divide-line">{propertyRules.map((r) => <Row key={r.key} r={r} setRecording={setRecording} setDelivering={setDelivering} />)}</ul></Card>
      </section>
      <section>
        <h2 className="mb-2 text-sm font-semibold uppercase tracking-wide text-muted">
          Tenancy{tenancyTenants.length ? `: ${tenancyTenants.map((t) => t.full_name).join(', ')}` : ''}
        </h2>
        {!tenancy ? (
          <EmptyState icon="users" title="No tenancy yet">Add a tenancy on the Property tab to see deposit, right to rent, alarm and information sheet checks.</EmptyState>
        ) : tenancy.status === 'ended' ? (
          <Card className="p-4 text-sm text-muted">This tenancy has ended. Its records remain in the ledger.</Card>
        ) : (
          <Card><ul className="divide-y divide-line">{tenancyRules.map((r, i) => <Row key={r.key + i} r={r} setRecording={setRecording} setDelivering={setDelivering} />)}</ul></Card>
        )}
      </section>
      {recording && <RecordDialog rule={recording} onClose={() => setRecording(null)} />}
      {delivering && <DeliveryDialog open onClose={() => setDelivering(null)} preset={{ rule: delivering.key.replace(/_copy$/, ''), documentId: delivering.record?.document_id ?? (rules.find((x) => x.key === delivering.key.replace(/_copy$/, ''))?.record?.document_id ?? null) }} />}
    </div>
  )
}
