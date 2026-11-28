import { useState } from 'react'
import { FilePicker } from '../../components/FilePicker'
import { Icon } from '../../components/icons'
import { Badge, Button, Card, Dialog, EmptyState, Input, Notice, Select, Textarea, useToast } from '../../components/ui'
import { daysBetween, formatDateTime, todayISO } from '../../lib/dates'
import { rpc } from '../../lib/supabase'
import type { DocumentRow, RepairRequest } from '../../lib/types'
import { useProp } from './context'

const STATUS: Record<RepairRequest['status'], string> = { open: 'Open', acknowledged: 'Acknowledged', scheduled: 'Scheduled', in_progress: 'In progress', completed: 'Completed', closed: 'Closed' }

export function RepairsTab() {
  const { repairs, tenancy, events } = useProp()
  const [logging, setLogging] = useState(false)
  const [updating, setUpdating] = useState<RepairRequest | null>(null)
  const list = repairs.filter((r) => !tenancy || r.tenancy_id === tenancy.id || r.tenancy_id === null)
  return (
    <div className="space-y-4">
      <Button icon="plus" onClick={() => setLogging(true)}>Log a repair</Button>
      {list.length === 0 ? (
        <EmptyState icon="wrench" title="No repairs logged">Repairs reported by your tenant through the portal appear here automatically, with their photos.</EmptyState>
      ) : (
        <div className="space-y-3">
          {list.map((r) => {
            const updates = events.filter((e) => e.data?.repair_id === r.id)
            const ackDays = r.acknowledged_at ? daysBetween(r.reported_at.slice(0, 10), r.acknowledged_at.slice(0, 10)) : null
            const doneDays = r.completed_at ? daysBetween(r.reported_at.slice(0, 10), r.completed_at.slice(0, 10)) : null
            return (
              <Card key={r.id} className="p-4">
                <div className="flex flex-wrap items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h3 className="font-medium">{r.title}</h3>
                      <Badge tone={r.priority === 'emergency' ? 'bad' : r.priority === 'urgent' ? 'warn' : 'neutral'}>{r.priority}</Badge>
                      <Badge tone={r.status === 'completed' || r.status === 'closed' ? 'ok' : 'info'}>{STATUS[r.status]}</Badge>
                      {r.reported_by === 'tenant' && <Badge tone="warn">From tenant</Badge>}
                    </div>
                    {r.location && <p className="mt-0.5 text-xs text-muted">{r.location}</p>}
                    {r.description && <p className="mt-2 text-sm">{r.description}</p>}
                    <p className="mt-2 text-xs text-muted">
                      Reported {formatDateTime(r.reported_at)}
                      {ackDays !== null && ` · acknowledged after ${ackDays} day${ackDays === 1 ? '' : 's'}`}
                      {doneDays !== null && ` · completed after ${doneDays} day${doneDays === 1 ? '' : 's'}`}
                      {!r.acknowledged_at && ` · not yet acknowledged (${daysBetween(r.reported_at.slice(0, 10), todayISO())} days)`}
                    </p>
                    {updates.length > 1 && (
                      <ol className="mt-3 space-y-1 border-l-2 border-line pl-3 text-xs">
                        {updates.map((u) => <li key={u.id}><span className="font-mono text-muted">#{u.seq}</span> {formatDateTime(u.recorded_at)} · {u.title}{u.body ? ` · ${u.body}` : ''}</li>)}
                      </ol>
                    )}
                  </div>
                  {r.status !== 'closed' && <Button size="sm" variant="secondary" onClick={() => setUpdating(r)}>Update</Button>}
                </div>
              </Card>
            )
          })}
        </div>
      )}
      <LogRepairDialog open={logging} onClose={() => setLogging(false)} />
      <UpdateRepairDialog repair={updating} onClose={() => setUpdating(null)} />
    </div>
  )
}

function LogRepairDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { property, tenancy, refresh } = useProp()
  const toast = useToast()
  const [f, setF] = useState({ title: '', description: '', location: '', priority: 'routine' })
  const [docs, setDocs] = useState<DocumentRow[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  async function save() {
    if (!f.title.trim()) return setError('Describe the problem in a few words')
    setBusy(true)
    try {
      await rpc('report_repair', { p_property: property.id, p_tenancy: tenancy?.id ?? null, p_title: f.title.trim(), p_description: f.description, p_location: f.location, p_priority: f.priority, p_docs: docs.map((d) => d.id), p_occurred: null })
      toast('Repair logged')
      setF({ title: '', description: '', location: '', priority: 'routine' })
      refresh()
      onClose()
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Dialog open={open} onClose={onClose} title="Log a repair" footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy} disabled={uploading}>Seal repair</Button></>}>
      <div className="space-y-4">
        <Input label="Problem" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={140} placeholder="e.g. Damp patch on bedroom ceiling" />
        <div className="grid gap-4 sm:grid-cols-2">
          <Input label="Where" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} maxLength={120} placeholder="Room or area" />
          <Select label="Priority" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
            <option value="routine">Routine</option><option value="urgent">Urgent</option><option value="emergency">Emergency</option>
          </Select>
        </div>
        <Textarea label="Details" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={5000} />
        <FilePicker target={{ propertyId: property.id, tenancyId: tenancy?.id ?? null, category: 'photo' }} onChange={(d, b) => { setDocs(d); setUploading(b) }} capture />
        {error && <Notice tone="bad">{error}</Notice>}
      </div>
    </Dialog>
  )
}

function UpdateRepairDialog({ repair, onClose }: { repair: RepairRequest | null; onClose: () => void }) {
  const { property, tenancy, refresh } = useProp()
  const toast = useToast()
  const [status, setStatus] = useState('acknowledged')
  const [note, setNote] = useState('')
  const [docs, setDocs] = useState<DocumentRow[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  if (!repair) return null
  async function save() {
    setBusy(true)
    try {
      await rpc('update_repair_status', { p_repair: repair!.id, p_status: status, p_note: note, p_docs: docs.map((d) => d.id), p_occurred: null })
      toast('Repair updated. Your tenant can see this in their portal.')
      setNote('')
      refresh()
      onClose()
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }
  return (
    <Dialog open onClose={onClose} title="Update repair" description={repair.title}
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button onClick={save} loading={busy} disabled={uploading}>Seal update</Button></>}>
      <div className="space-y-4">
        <Select label="Status" value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="acknowledged">Acknowledged</option><option value="scheduled">Scheduled: contractor booked</option><option value="in_progress">In progress</option>
          <option value="completed">Completed</option><option value="closed">Closed (no further action)</option>
        </Select>
        <Textarea label="Update for the record (visible to the tenant)" value={note} onChange={(e) => setNote(e.target.value)} maxLength={5000} placeholder="e.g. Engineer booked for Thursday 9–11am" />
        <FilePicker target={{ propertyId: property.id, tenancyId: tenancy?.id ?? null }} label="Attach invoice or photos" onChange={(d, b) => { setDocs(d); setUploading(b) }} />
        <p className="flex items-center gap-1.5 text-xs text-muted"><Icon name="info" className="size-3.5" />The time of this update is set by the server.</p>
      </div>
    </Dialog>
  )
}
