import { useState } from 'react'
import { formatDateTime, daysBetween } from '../lib/dates'
import type { AnchorProof } from '../lib/data'
import { openDocument } from '../lib/upload'
import type { DocumentRow, EvidenceEvent } from '../lib/types'
import { Icon, type IconName } from './icons'
import { Badge, HashText, cx, useToast } from './ui'

export const KIND_META: Record<string, { label: string; icon: IconName }> = {
  ledger_opened: { label: 'Ledger opened', icon: 'lock' },
  tenancy_started: { label: 'Tenancy', icon: 'users' },
  tenancy_ended: { label: 'Tenancy ended', icon: 'users' },
  tenant_added: { label: 'Tenant', icon: 'users' },
  note: { label: 'Note', icon: 'pen' },
  communication: { label: 'Communication', icon: 'message' },
  inspection: { label: 'Inspection', icon: 'eye' },
  repair_reported: { label: 'Repair reported', icon: 'wrench' },
  repair_status: { label: 'Repair update', icon: 'wrench' },
  contractor_visit: { label: 'Contractor visit', icon: 'wrench' },
  rent_due_changed: { label: 'Rent change', icon: 'pound' },
  rent_payment: { label: 'Rent payment', icon: 'pound' },
  rent_payment_voided: { label: 'Payment voided', icon: 'pound' },
  document_added: { label: 'File added', icon: 'file' },
  document_delivered: { label: 'Document delivered', icon: 'send' },
  delivery_opened: { label: 'Document opened', icon: 'eye' },
  delivery_acknowledged: { label: 'Receipt confirmed', icon: 'check' },
  compliance_recorded: { label: 'Compliance record', icon: 'shield' },
  notice_served: { label: 'Notice served', icon: 'send' },
  annotation: { label: 'Annotation', icon: 'pen' },
  bundle_exported: { label: 'Bundle exported', icon: 'layers' },
}

export function EventCard({ e, docs, proof, annotations, onAnnotate }: {
  e: EvidenceEvent; docs: Map<string, DocumentRow>; proof?: AnchorProof; annotations: EvidenceEvent[]; onAnnotate?: (e: EvidenceEvent) => void
}) {
  const toast = useToast()
  const [open, setOpen] = useState(false)
  const meta = KIND_META[e.kind] ?? { label: e.kind, icon: 'file' as IconName }
  const lag = daysBetween(e.occurred_at.slice(0, 10), e.recorded_at.slice(0, 10))
  const tenant = e.actor_type === 'tenant'
  return (
    <article className={cx('relative rounded-2xl border bg-surface p-4', e.nature === 'annotation' ? 'border-dashed border-info/50' : 'border-line')}>
      <div className="flex items-start gap-3">
        <div className={cx('grid size-9 shrink-0 place-items-center rounded-xl', tenant ? 'bg-accent/15 text-accent' : e.nature === 'system' ? 'bg-surface-2 text-muted' : 'bg-brand-soft text-brand')}>
          <Icon name={meta.icon} className="size-[18px]" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono text-xs text-muted">#{e.seq}</span>
            <h3 className="font-medium leading-snug">{e.title}</h3>
          </div>
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted">
            <span>{meta.label}</span>
            <span>{e.actor_label}</span>
            <span title="Date given by the person recording it">Occurred {formatDateTime(e.occurred_at)}</span>
            {lag > 1 && e.kind !== 'tenancy_started' && <span className="text-warn" title="Server time when this was sealed">Recorded {lag} days later</span>}
          </div>
          {e.body && <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed">{e.body}</p>}
          {e.document_ids.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {e.document_ids.map((id) => {
                const d = docs.get(id)
                return (
                  <button key={id} onClick={() => openDocument(id).catch((err) => toast(err.message, 'bad'))}
                    className="inline-flex max-w-full items-center gap-1.5 rounded-lg border border-line bg-surface-2 px-2.5 py-1.5 text-xs hover:bg-line/40">
                    <Icon name={d?.mime_type.startsWith('image/') ? 'camera' : 'file'} className="size-3.5 shrink-0" />
                    <span className="truncate">{d?.original_filename ?? 'File'}</span>
                  </button>
                )
              })}
            </div>
          )}
          {annotations.length > 0 && (
            <div className="mt-3 space-y-2 border-l-2 border-info/40 pl-3">
              {annotations.map((a) => (
                <div key={a.id} className="text-sm">
                  <p className="text-xs font-medium text-info">#{a.seq} · {String(a.data?.annotation_type ?? 'note').replace('_', ' ')} by {a.actor_label} · {formatDateTime(a.recorded_at)}</p>
                  <p className="whitespace-pre-wrap">{a.body}</p>
                </div>
              ))}
            </div>
          )}
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {e.nature === 'annotation' && <Badge tone="info">Annotation added later</Badge>}
            {e.nature === 'system' && <Badge>Recorded by system</Badge>}
            {tenant && <Badge tone="warn">Submitted by tenant</Badge>}
            <Badge tone={proof ? 'ok' : 'neutral'} icon="anchor">{proof ? 'Anchored' : 'Awaiting anchor'}</Badge>
            <button className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => setOpen((o) => !o)}>{open ? 'Hide' : 'Integrity details'}</button>
            {onAnnotate && e.nature !== 'system' && e.kind !== 'annotation' && (
              <button className="text-xs text-muted underline-offset-2 hover:text-ink hover:underline" onClick={() => onAnnotate(e)}>Add context or correction</button>
            )}
          </div>
          {open && (
            <dl className="mt-3 grid gap-1.5 rounded-xl bg-surface-2 p-3 text-xs animate-fade sm:grid-cols-[120px_1fr]">
              <dt className="text-muted">Sealed at</dt><dd className="font-mono">{new Date(e.recorded_at).toISOString()}</dd>
              <dt className="text-muted">Fingerprint</dt><dd><HashText hash={e.hash} short={false} /></dd>
              <dt className="text-muted">Previous</dt><dd>{e.prev_hash ? <HashText hash={e.prev_hash} /> : 'first entry'}</dd>
              {e.document_ids.map((id) => docs.get(id)).filter(Boolean).map((d) => (
                <div key={d!.id} className="contents"><dt className="truncate text-muted">{d!.original_filename}</dt><dd><HashText hash={d!.server_sha256} /></dd></div>
              ))}
              <dt className="text-muted">Anchor</dt><dd>{proof ? `In batch ${proof.batch_id.slice(0, 8)}, leaf ${proof.leaf_index}` : 'Will be included in the next hourly anchor'}</dd>
            </dl>
          )}
        </div>
      </div>
    </article>
  )
}
