// Evidence gap & consistency analysis for bundles. Findings describe what is (not) RECORDED in
// Letproof. They never state legal conclusions ("you will lose", "notice is invalid").

import { daysBetween, formatDate, formatGBP } from './dates'
import type { ArrearsSummary } from './rent'
import type { RuleResult } from './rules/england'
import type { BundlePurpose, Delivery, DocumentRow, EvidenceEvent, RepairRequest, Tenancy } from './types'

export type Finding = { level: 'missing' | 'check' | 'info'; title: string; detail: string }

export const PURPOSE_LABEL: Record<BundlePurpose, string> = {
  deposit_dispute: 'Deposit dispute',
  possession: 'Possession proceedings',
  complaint: 'Complaint or disrepair',
  full_record: 'Full tenancy record',
}

export const PURPOSE_DESCRIPTION: Record<BundlePurpose, string> = {
  deposit_dispute: 'Condition at check-in and check-out, deposit handling, repairs and communications.',
  possession: 'Rent schedule, payments, notices served, compliance records and communications.',
  complaint: 'Repair requests with response times, contractor visits, safety certificates and communications.',
  full_record: 'Every event in the tenancy, in order.',
}

/** Which event kinds each purpose includes by default (annotations of included events always come along). */
export const PURPOSE_KINDS: Record<BundlePurpose, string[] | 'all'> = {
  deposit_dispute: ['tenancy_started', 'tenancy_ended', 'inspection', 'repair_reported', 'repair_status', 'contractor_visit',
    'communication', 'document_added', 'document_delivered', 'delivery_opened', 'delivery_acknowledged', 'compliance_recorded', 'note'],
  possession: ['tenancy_started', 'tenancy_ended', 'rent_due_changed', 'rent_payment', 'rent_payment_voided', 'notice_served',
    'communication', 'document_delivered', 'delivery_opened', 'delivery_acknowledged', 'compliance_recorded', 'note', 'document_added'],
  complaint: ['tenancy_started', 'repair_reported', 'repair_status', 'contractor_visit', 'inspection', 'communication',
    'compliance_recorded', 'document_delivered', 'delivery_opened', 'delivery_acknowledged', 'note', 'document_added'],
  full_record: 'all',
}

export function selectEvents(events: EvidenceEvent[], purpose: BundlePurpose, tenancyId: string | null): EvidenceEvent[] {
  const kinds = PURPOSE_KINDS[purpose]
  const inScope = events.filter((e) => tenancyId === null || e.tenancy_id === tenancyId || e.tenancy_id === null)
  const base = inScope.filter((e) => e.kind !== 'annotation' && e.kind !== 'bundle_exported' && (kinds === 'all' || kinds.includes(e.kind)))
  // property-level events (no tenancy) only if they are compliance records or the ledger opening
  const filtered = base.filter((e) => e.tenancy_id !== null || ['compliance_recorded', 'ledger_opened', 'document_added'].includes(e.kind) || kinds === 'all')
  const ids = new Set(filtered.map((e) => e.id))
  const annotations = inScope.filter((e) => e.kind === 'annotation' && e.annotates && ids.has(e.annotates))
  return [...filtered, ...annotations].sort((a, b) => a.seq - b.seq)
}

type Input = {
  purpose: BundlePurpose
  tenancy: Tenancy
  events: EvidenceEvent[] // the selected events
  documents: DocumentRow[]
  rules: RuleResult[]
  repairs: RepairRequest[]
  deliveries: Delivery[]
  arrears: ArrearsSummary | null
  today: string
}

function inspections(events: EvidenceEvent[], type: string) {
  return events.filter((e) => e.kind === 'inspection' && e.data?.inspection_type === type)
}

export function analyse(i: Input): Finding[] {
  const f: Finding[] = []
  const docsById = new Map(i.documents.map((d) => [d.id, d]))
  const tenancyDocs = i.documents.filter((d) => d.tenancy_id === i.tenancy.id)

  if (!tenancyDocs.some((d) => d.category === 'tenancy_agreement'))
    f.push({ level: 'missing', title: 'No tenancy agreement uploaded', detail: 'Upload the signed agreement (or written statement of terms) for this tenancy.' })

  // Rule state relevant to this tenancy
  for (const r of i.rules.filter((r) => r.tenancyId === i.tenancy.id || r.scope === 'property')) {
    if (r.state === 'overdue' || r.state === 'missing') f.push({ level: 'missing', title: `${r.title}: ${r.headline}`, detail: r.detail })
    else if (r.state === 'attention') f.push({ level: 'check', title: `${r.title}: ${r.headline}`, detail: r.detail })
  }

  if (i.purpose === 'deposit_dispute' || i.purpose === 'full_record') {
    const checkIn = inspections(i.events, 'check_in')
    const checkOut = inspections(i.events, 'check_out')
    if (!checkIn.length) f.push({ level: 'missing', title: 'No check-in inspection recorded', detail: 'Deposit adjudicators decide on written evidence; the condition at the start is usually central.' })
    else if (!checkIn.some((e) => e.document_ids.some((id) => docsById.get(id)?.category === 'photo' || docsById.get(id)?.mime_type.startsWith('image/'))))
      f.push({ level: 'check', title: 'Check-in inspection has no photos attached', detail: 'Dated photos of each room help show the starting condition.' })
    if (i.tenancy.status === 'ended' && !checkOut.length)
      f.push({ level: 'missing', title: 'No check-out inspection recorded', detail: 'Record the condition at the end of the tenancy with photos.' })
    for (const ins of checkIn) {
      const lag = daysBetween(ins.occurred_at.slice(0, 10), i.tenancy.start_date)
      if (Math.abs(lag) > 7) f.push({ level: 'check', title: 'Check-in inspection is not close to the start date', detail: `Inspection dated ${formatDate(ins.occurred_at)}, tenancy started ${formatDate(i.tenancy.start_date)}.` })
    }
  }

  if (i.purpose === 'possession' || i.purpose === 'full_record') {
    if (i.arrears) {
      if (i.arrears.balance > 0)
        f.push({ level: 'info', title: `Recorded balance owed: ${formatGBP(i.arrears.balance)} (≈ ${i.arrears.monthsOwed} months of current rent)`,
          detail: `Calculated from the rent schedule and payments recorded in Letproof as at ${formatDate(i.arrears.asOf)}. Rent arrears grounds have specific thresholds; check the current Form 3A legal wording.` })
      if (!i.events.some((e) => e.kind === 'rent_payment'))
        f.push({ level: 'check', title: 'No rent payments recorded', detail: 'If rent has been paid, record payments so the schedule is complete.' })
    }
    if (!i.events.some((e) => e.kind === 'notice_served' || (e.kind === 'document_delivered' && /form 3a|possession/i.test(e.title))))
      f.push({ level: 'info', title: 'No possession notice recorded', detail: 'If a notice has been served, record it with the notice attached and how it was served.' })
  }

  if (i.purpose === 'complaint' || i.purpose === 'full_record') {
    for (const r of i.repairs.filter((r) => r.tenancy_id === i.tenancy.id)) {
      if (!r.acknowledged_at && r.status === 'open')
        f.push({ level: 'check', title: `Repair not yet acknowledged: ${r.title}`, detail: `Reported ${formatDate(r.reported_at)} (${daysBetween(r.reported_at.slice(0, 10), i.today)} days ago).` })
      else if (r.status !== 'completed' && r.status !== 'closed')
        f.push({ level: 'info', title: `Repair still open: ${r.title}`, detail: `Reported ${formatDate(r.reported_at)}, status ${r.status.replace('_', ' ')}.` })
    }
  }

  // Consistency: entries recorded long after the event they describe
  const late = i.events.filter((e) => e.nature === 'original' && e.actor_type !== 'system' && e.kind !== 'tenancy_started' && e.kind !== 'rent_payment'
    && daysBetween(e.occurred_at.slice(0, 10), e.recorded_at.slice(0, 10)) > 14)
  if (late.length)
    f.push({ level: 'check', title: `${late.length} entr${late.length === 1 ? 'y was' : 'ies were'} recorded more than 14 days after the date given`,
      detail: `Events #${late.slice(0, 12).map((e) => e.seq).join(', #')}${late.length > 12 ? '…' : ''}. Both dates are shown in the chronology; later-recorded entries usually carry less weight than contemporaneous ones.` })

  const corrections = i.events.filter((e) => e.kind === 'annotation' && e.data?.annotation_type === 'correction')
  if (corrections.length)
    f.push({ level: 'info', title: `${corrections.length} correction${corrections.length === 1 ? '' : 's'} added after the original entries`, detail: 'Originals are unchanged; corrections are shown beside them.' })

  const voided = i.events.filter((e) => e.kind === 'rent_payment_voided')
  if (voided.length) f.push({ level: 'info', title: `${voided.length} payment entr${voided.length === 1 ? 'y' : 'ies'} voided`, detail: 'Voided entries remain in the ledger with the reason given.' })

  const order = { missing: 0, check: 1, info: 2 }
  return f.sort((a, b) => order[a.level] - order[b.level])
}
