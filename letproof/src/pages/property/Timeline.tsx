import { useMemo, useState } from 'react'
import { EventCard, KIND_META } from '../../components/EventCard'
import { FilePicker } from '../../components/FilePicker'
import { Button, Dialog, EmptyState, Input, Notice, Select, Textarea, useToast } from '../../components/ui'
import { rpc } from '../../lib/supabase'
import type { DocumentRow, EvidenceEvent } from '../../lib/types'
import { useProp } from './context'

type Kind = 'note' | 'communication' | 'inspection' | 'contractor_visit' | 'notice_served'

const KIND_OPTIONS: { value: Kind; label: string; hint: string }[] = [
  { value: 'inspection', label: 'Inspection', hint: 'Check-in, periodic or check-out condition, with photos' },
  { value: 'communication', label: 'Communication', hint: 'A call, email, text, letter or conversation' },
  { value: 'contractor_visit', label: 'Contractor visit', hint: 'Who attended, what was done, invoices' },
  { value: 'notice_served', label: 'Notice served', hint: 'Form 4A, Form 3A or another notice, and how it was served' },
  { value: 'note', label: 'Note', hint: 'Anything else worth recording' },
]

function localNow() {
  const d = new Date()
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset())
  return d.toISOString().slice(0, 16)
}

export function RecordDialog({ open, onClose, initialKind = 'inspection' }: { open: boolean; onClose: () => void; initialKind?: Kind }) {
  const { property, tenancy, refresh } = useProp()
  const toast = useToast()
  const [kind, setKind] = useState<Kind>(initialKind)
  const [title, setTitle] = useState('')
  const [body, setBody] = useState('')
  const [when, setWhen] = useState(localNow())
  const [extra, setExtra] = useState<Record<string, string>>({ inspection_type: 'check_in', channel: 'phone', direction: 'from_tenant', notice_type: 'form_4a', method: 'hand' })
  const [docs, setDocs] = useState<DocumentRow[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [pickerKey, setPickerKey] = useState(0)

  const defaultTitle = () => {
    if (kind === 'inspection') return ({ check_in: 'Check-in inspection', periodic: 'Periodic inspection', check_out: 'Check-out inspection' } as Record<string, string>)[extra.inspection_type]
    if (kind === 'communication') return `${extra.channel === 'in_person' ? 'Conversation' : extra.channel[0].toUpperCase() + extra.channel.slice(1)} ${extra.direction === 'from_tenant' ? 'from tenant' : 'to tenant'}`
    if (kind === 'notice_served') return ({ form_4a: 'Rent increase notice (Form 4A) served', form_3a: 'Possession notice (Form 3A) served', other: 'Notice served' } as Record<string, string>)[extra.notice_type]
    if (kind === 'contractor_visit') return extra.contractor ? `Contractor visit: ${extra.contractor}` : 'Contractor visit'
    return 'Note'
  }

  function reset() {
    setTitle(''); setBody(''); setDocs([]); setWhen(localNow()); setError(null); setPickerKey((k) => k + 1)
  }

  async function save() {
    setError(null)
    const occurred = new Date(when)
    if (Number.isNaN(occurred.getTime())) return setError('Enter when it happened')
    if (occurred.getTime() > Date.now() + 5 * 60000) return setError('The date cannot be in the future')
    setBusy(true)
    try {
      const data: Record<string, string> = {}
      if (kind === 'inspection') data.inspection_type = extra.inspection_type
      if (kind === 'communication') Object.assign(data, { channel: extra.channel, direction: extra.direction })
      if (kind === 'notice_served') Object.assign(data, { notice_type: extra.notice_type, method: extra.method })
      if (kind === 'contractor_visit' && extra.contractor) data.contractor = extra.contractor
      await rpc('record_event', {
        p_property: property.id, p_tenancy: tenancy?.id ?? null, p_kind: kind, p_title: (title.trim() || defaultTitle()).slice(0, 200),
        p_body: body, p_data: data, p_docs: docs.map((d) => d.id), p_occurred: occurred.toISOString(),
      })
      toast('Recorded and sealed')
      refresh()
      reset()
      onClose()
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const opt = KIND_OPTIONS.find((k) => k.value === kind)!
  return (
    <Dialog open={open} onClose={onClose} title="Record evidence" description="Once saved, this entry is sealed and cannot be edited. You can add context or corrections later." wide
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy} disabled={uploading}>{uploading ? 'Waiting for uploads…' : 'Seal entry'}</Button></>}>
      <div className="space-y-4">
        <Select label="What are you recording?" value={kind} onChange={(e) => setKind(e.target.value as Kind)} hint={opt.hint}>
          {KIND_OPTIONS.map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </Select>
        {kind === 'inspection' && (
          <Select label="Inspection type" value={extra.inspection_type} onChange={(e) => setExtra({ ...extra, inspection_type: e.target.value })}>
            <option value="check_in">Check-in (start of tenancy)</option><option value="periodic">Periodic / mid-term</option><option value="check_out">Check-out (end of tenancy)</option>
          </Select>
        )}
        {kind === 'communication' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="Channel" value={extra.channel} onChange={(e) => setExtra({ ...extra, channel: e.target.value })}>
              <option value="phone">Phone call</option><option value="email">Email</option><option value="text">Text / WhatsApp</option><option value="letter">Letter</option><option value="in_person">In person</option>
            </Select>
            <Select label="Direction" value={extra.direction} onChange={(e) => setExtra({ ...extra, direction: e.target.value })}>
              <option value="from_tenant">From tenant</option><option value="to_tenant">To tenant</option>
            </Select>
          </div>
        )}
        {kind === 'notice_served' && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label="Notice" value={extra.notice_type} onChange={(e) => setExtra({ ...extra, notice_type: e.target.value })}>
              <option value="form_4a">Rent increase (Form 4A, section 13)</option><option value="form_3a">Possession (Form 3A, section 8)</option><option value="other">Other notice</option>
            </Select>
            <Select label="How it was served" value={extra.method} onChange={(e) => setExtra({ ...extra, method: e.target.value })}>
              <option value="hand">By hand</option><option value="post">First-class post</option><option value="recorded">Recorded / signed-for post</option><option value="email">Email (if agreed in writing)</option><option value="other">Other</option>
            </Select>
          </div>
        )}
        {kind === 'contractor_visit' && <Input label="Contractor" value={extra.contractor ?? ''} onChange={(e) => setExtra({ ...extra, contractor: e.target.value })} placeholder="Name and company" />}
        <Input label="Title" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={defaultTitle()} maxLength={200} />
        <Textarea label="Details" value={body} onChange={(e) => setBody(e.target.value)} rows={5} maxLength={20000}
          placeholder={kind === 'inspection' ? 'Room by room: condition, cleanliness, meter readings, keys handed over…' : kind === 'communication' ? 'What was said or written, as accurately as you can' : ''} />
        <Input label="When it happened" type="datetime-local" value={when} max={localNow()} onChange={(e) => setWhen(e.target.value)}
          hint="Both this date and the server’s recording time are kept. Entries recorded long after the event usually carry less weight." />
        <FilePicker key={pickerKey} target={{ propertyId: property.id, tenancyId: tenancy?.id ?? null, category: kind === 'inspection' ? 'photo' : kind === 'notice_served' ? 'notice' : undefined }}
          onChange={(d, b) => { setDocs(d); setUploading(b) }} capture={kind === 'inspection'} />
        {kind === 'notice_served' && <Notice tone="info">Recording a notice here proves what you recorded and when. Whether it was validly served depends on the notice rules and your tenancy agreement.</Notice>}
        {error && <Notice tone="bad">{error}</Notice>}
      </div>
    </Dialog>
  )
}

export function AnnotateDialog({ event, onClose }: { event: EvidenceEvent | null; onClose: () => void }) {
  const { refresh } = useProp()
  const toast = useToast()
  const [type, setType] = useState('context')
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  async function save() {
    if (!event || !body.trim()) return
    setBusy(true)
    try {
      await rpc('annotate_event', { p_event: event.id, p_type: type, p_body: body.trim() })
      toast('Annotation sealed')
      setBody('')
      refresh()
      onClose()
    } catch (e) {
      toast((e as Error).message, 'bad')
    } finally {
      setBusy(false)
    }
  }
  return (
    <Dialog open={!!event} onClose={onClose} title={`Annotate entry #${event?.seq ?? ''}`} description="The original entry stays exactly as it is. Your annotation is sealed as a new entry linked to it."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy} disabled={!body.trim()}>Seal annotation</Button></>}>
      <div className="space-y-4">
        <p className="rounded-xl bg-surface-2 p-3 text-sm">{event?.title}</p>
        <Select label="Type" value={type} onChange={(e) => setType(e.target.value)}>
          <option value="context">Context: extra information</option><option value="correction">Correction: something in the original is wrong</option><option value="follow_up">Follow-up: what happened next</option>
        </Select>
        <Textarea label="Annotation" value={body} onChange={(e) => setBody(e.target.value)} maxLength={20000} />
      </div>
    </Dialog>
  )
}

export function TimelineTab() {
  const { events, documents, proofs, tenancy } = useProp()
  const [recording, setRecording] = useState(false)
  const [annotating, setAnnotating] = useState<EvidenceEvent | null>(null)
  const [filter, setFilter] = useState('all')
  const [scope, setScope] = useState<'tenancy' | 'all'>('tenancy')
  const docs = useMemo(() => new Map(documents.map((d) => [d.id, d])), [documents])
  const proofMap = useMemo(() => new Map(proofs.map((p) => [p.event_id, p])), [proofs])
  const annotationsOf = useMemo(() => {
    const m = new Map<string, EvidenceEvent[]>()
    for (const e of events) if (e.kind === 'annotation' && e.annotates) m.set(e.annotates, [...(m.get(e.annotates) ?? []), e])
    return m
  }, [events])

  const shown = events
    .filter((e) => e.kind !== 'annotation')
    .filter((e) => scope === 'all' || !tenancy || e.tenancy_id === tenancy.id || e.tenancy_id === null)
    .filter((e) => filter === 'all' || (filter === 'tenant' ? e.actor_type === 'tenant' : e.kind === filter || (filter === 'repair' && e.kind.startsWith('repair')) || (filter === 'rent' && e.kind.startsWith('rent')) || (filter === 'delivery' && (e.kind.startsWith('delivery') || e.kind === 'document_delivered'))))
    .slice()
    .reverse()

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <Button icon="plus" onClick={() => setRecording(true)}>Record evidence</Button>
        <Select aria-label="Filter" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-10 w-auto text-sm">
          <option value="all">All entries</option><option value="inspection">Inspections</option><option value="communication">Communications</option><option value="repair">Repairs</option>
          <option value="rent">Rent</option><option value="delivery">Deliveries</option><option value="notice_served">Notices</option><option value="compliance_recorded">Compliance</option>
          <option value="document_added">Files</option><option value="tenant">Submitted by tenants</option>
        </Select>
        {tenancy && (
          <Select aria-label="Scope" value={scope} onChange={(e) => setScope(e.target.value as 'tenancy' | 'all')} className="h-10 w-auto text-sm">
            <option value="tenancy">This tenancy</option><option value="all">Whole property history</option>
          </Select>
        )}
      </div>
      {shown.length === 0 ? (
        <EmptyState icon="clock" title="Nothing recorded yet" action={<Button onClick={() => setRecording(true)}>Record your first entry</Button>}>
          Start with a check-in inspection with photos of every room, or record the latest conversation with your tenant.
        </EmptyState>
      ) : (
        <ol className="space-y-3">
          {shown.map((e) => (
            <li key={e.id}><EventCard e={e} docs={docs} proof={proofMap.get(e.id)} annotations={annotationsOf.get(e.id) ?? []} onAnnotate={setAnnotating} /></li>
          ))}
        </ol>
      )}
      <p className="text-center text-xs text-muted">{events.length} sealed entries in this ledger · {Object.keys(KIND_META).length} entry types</p>
      <RecordDialog open={recording} onClose={() => setRecording(false)} />
      <AnnotateDialog event={annotating} onClose={() => setAnnotating(null)} />
    </div>
  )
}
