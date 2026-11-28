// Landlord obligations for assured tenancies of private rented homes in ENGLAND.
//
// Rules here must only encode requirements stated in official sources (GOV.UK, HSE,
// legislation.gov.uk). Every rule lists its sources. Where we are summarising something whose detail
// depends on circumstances, `verify` is true and the UI tells the landlord to check the guidance.
// This is record-keeping support, not legal advice.

import { addDays, addMonths, daysBetween, formatDate } from '../dates'
import type { ComplianceRecord, Delivery, Property, Tenancy } from '../types'

export const RULES_REVIEWED_ON = '2026-11-28'
export const JURISDICTION = 'england' as const

export type Source = { label: string; url: string }
export type RuleScope = 'property' | 'tenancy'
export type RuleState = 'ok' | 'due_soon' | 'overdue' | 'missing' | 'attention' | 'info'

export type RuleResult = {
  key: string
  title: string
  scope: RuleScope
  tenancyId: string | null
  state: RuleState
  headline: string
  detail: string
  dueOn: string | null
  lastDoneOn: string | null
  expiresOn: string | null
  record: ComplianceRecord | null
  delivery: { required: boolean; state: 'recorded' | 'missing' | 'not_yet_due'; dueOn: string | null; purpose: string } | null
  sources: Source[]
  verify: boolean
  recordAs: { label: string; validityMonths: number | null; asksExpiry: boolean; asksBand?: boolean } | null
}

const S = {
  gasHSE: { label: 'HSE: Gas safety – landlords and letting agents', url: 'https://www.hse.gov.uk/gas/landlords/index.htm' },
  gasReg: { label: 'Gas Safety (Installation and Use) Regulations 1998, reg. 36', url: 'https://www.legislation.gov.uk/uksi/1998/2451/regulation/36' },
  elecGuide: {
    label: 'GOV.UK: Electrical safety standards in the private rented sector',
    url: 'https://www.gov.uk/government/publications/electrical-safety-standards-in-the-private-rented-sector-guidance-for-landlords-tenants-and-local-authorities',
  },
  elecReg: { label: 'Electrical Safety Standards in the Private Rented Sector (England) Regulations 2020', url: 'https://www.legislation.gov.uk/uksi/2020/312/contents/made' },
  mees: {
    label: 'GOV.UK: Domestic private rented property minimum energy efficiency standard',
    url: 'https://www.gov.uk/guidance/domestic-private-rented-property-minimum-energy-efficiency-standard-landlord-guidance',
  },
  alarms: {
    label: 'GOV.UK: Smoke and carbon monoxide alarms – explanatory booklet for landlords',
    url: 'https://www.gov.uk/government/publications/smoke-and-carbon-monoxide-alarms-explanatory-booklet-for-landlords',
  },
  deposit: { label: 'GOV.UK: Tenancy deposit protection', url: 'https://www.gov.uk/tenancy-deposit-protection' },
  depositAct: { label: 'Housing Act 2004, s.213', url: 'https://www.legislation.gov.uk/ukpga/2004/34/section/213' },
  r2r: { label: "GOV.UK: Check your tenant's right to rent", url: 'https://www.gov.uk/check-tenant-right-to-rent-documents' },
  rra: {
    label: "GOV.UK: Renters' Rights Act – an overview for landlords",
    url: 'https://www.gov.uk/guidance/renting-out-your-property-guidance-for-landlords-and-letting-agents/renters-rights-act-an-overview-for-landlords',
  },
  rraAct: { label: "Renters' Rights Act 2025", url: 'https://www.legislation.gov.uk/ukpga/2025/26' },
  prsDb: { label: 'GOV.UK: Register your rental property service – guidance for landlords', url: 'https://www.gov.uk/guidance/register-your-rental-property-service-guidance-for-landlords' },
  hmo: { label: 'GOV.UK: House in multiple occupation licence', url: 'https://www.gov.uk/house-in-multiple-occupation-licence' },
  selective: {
    label: 'GOV.UK: Selective licensing in the private rented sector',
    url: 'https://www.gov.uk/government/publications/selective-licensing-in-the-private-rented-sector-a-guide-for-local-authorities',
  },
} satisfies Record<string, Source>

export const SOURCES = S

const RRA_COMMENCEMENT = '2026-05-01'
const RRA_INFO_SHEET_DEADLINE = '2026-05-31'
const DUE_SOON_DAYS = 60

type Ctx = {
  property: Property
  tenancies: Tenancy[]
  records: ComplianceRecord[]
  deliveries: Delivery[]
  today: string
}

function latest(records: ComplianceRecord[], key: string, tenancyId: string | null = null) {
  return (
    records
      .filter((r) => r.rule_key === key && (tenancyId === null || r.tenancy_id === tenancyId))
      .sort((a, b) => (a.done_on < b.done_on ? 1 : a.done_on > b.done_on ? -1 : a.created_at < b.created_at ? 1 : -1))[0] ?? null
  )
}

function expiryState(expires: string | null, today: string): RuleState {
  if (!expires) return 'ok'
  const d = daysBetween(today, expires)
  if (d < 0) return 'overdue'
  if (d <= DUE_SOON_DAYS) return 'due_soon'
  return 'ok'
}

function deliveryFor(ctx: Ctx, tenancyId: string, key: string, after: string | null) {
  return ctx.deliveries.find(
    (d) =>
      d.tenancy_id === tenancyId &&
      d.rule_key === key &&
      (!after || (d.declared_delivered_at ?? d.made_available_at ?? d.created_at).slice(0, 10) >= after),
  )
}

function activeTenancies(ctx: Ctx) {
  return ctx.tenancies.filter((t) => t.status !== 'ended')
}

function base(key: string, title: string, scope: RuleScope, tenancyId: string | null, sources: Source[]): RuleResult {
  return {
    key, title, scope, tenancyId, state: 'missing', headline: '', detail: '', dueOn: null, lastDoneOn: null,
    expiresOn: null, record: null, delivery: null, sources, verify: false, recordAs: null,
  }
}

/** Periodic safety certificate that must also be copied to tenants within 28 days. */
function periodicCertificate(
  ctx: Ctx, key: string, title: string, months: number, sources: Source[], what: string,
): RuleResult[] {
  const out: RuleResult[] = []
  const rec = latest(ctx.records, key)
  const r = base(key, title, 'property', null, sources)
  r.recordAs = { label: `Record ${what}`, validityMonths: months, asksExpiry: true }
  if (!rec) {
    r.state = activeTenancies(ctx).length ? 'overdue' : 'missing'
    r.headline = `No ${what} recorded`
    r.detail = `Record the most recent ${what} and attach the certificate.`
  } else {
    r.record = rec
    r.lastDoneOn = rec.done_on
    r.expiresOn = rec.expires_on ?? addMonths(rec.done_on, months)
    r.dueOn = r.expiresOn
    r.state = expiryState(r.expiresOn, ctx.today)
    r.headline =
      r.state === 'overdue' ? `Expired on ${formatDate(r.expiresOn)}`
      : r.state === 'due_soon' ? `Due by ${formatDate(r.expiresOn)}`
      : `Valid until ${formatDate(r.expiresOn)}`
    r.detail = `Last ${what}: ${formatDate(rec.done_on)}${rec.reference ? ` (ref ${rec.reference})` : ''}.`
  }
  out.push(r)

  // copy to each current tenant within 28 days of the check (or before a new tenant moves in)
  if (rec) {
    for (const t of activeTenancies(ctx)) {
      const d = base(`${key}_copy`, `${title}: copy given to tenant`, 'tenancy', t.id, sources)
      const dueOn = t.start_date > rec.done_on ? t.start_date : addDays(rec.done_on, 28)
      const del = deliveryFor(ctx, t.id, key, rec.done_on)
      d.delivery = { required: true, state: del ? 'recorded' : daysBetween(ctx.today, dueOn) < 0 ? 'missing' : 'not_yet_due', dueOn, purpose: `${title} (copy for tenant)` }
      d.dueOn = dueOn
      d.state = del ? 'ok' : daysBetween(ctx.today, dueOn) < 0 ? 'overdue' : 'due_soon'
      d.headline = del ? 'Delivery recorded' : `Give a copy by ${formatDate(dueOn)}`
      d.detail = del
        ? `Recorded via ${del.method}${del.acknowledged_at ? ', tenant confirmed receipt' : del.first_opened_at ? ', opened in portal' : ''}.`
        : 'Share the certificate through the tenant portal or record how you delivered it.'
      out.push(d)
    }
  }
  return out
}

export function evaluateEngland(ctx: Ctx): RuleResult[] {
  const { property: p, today } = ctx
  const out: RuleResult[] = []

  // --- Gas safety (only where there is a gas supply/appliance)
  if (p.has_gas) {
    out.push(...periodicCertificate(ctx, 'gas_safety', 'Gas safety check', 12, [S.gasHSE, S.gasReg], 'gas safety check'))
  }

  // --- Electrical installation condition report (at least every 5 years)
  out.push(...periodicCertificate(ctx, 'eicr', 'Electrical safety report (EICR)', 60, [S.elecGuide, S.elecReg], 'electrical inspection (EICR)'))

  // --- EPC
  {
    const rec = latest(ctx.records, 'epc')
    const r = base('epc', 'Energy Performance Certificate', 'property', null, [S.mees])
    r.recordAs = { label: 'Record EPC', validityMonths: 120, asksExpiry: true, asksBand: true }
    if (!rec) {
      r.state = 'missing'
      r.headline = 'No EPC recorded'
      r.detail = 'Record the current EPC, its rating and expiry date.'
    } else {
      r.record = rec
      r.lastDoneOn = rec.done_on
      r.expiresOn = rec.expires_on ?? addMonths(rec.done_on, 120)
      r.state = expiryState(r.expiresOn, today)
      const band = String(rec.details?.band ?? '').toUpperCase()
      r.headline = `Rating ${band || '?'} · valid until ${formatDate(r.expiresOn)}`
      r.detail = ''
      if (band === 'F' || band === 'G') {
        r.state = 'attention'
        r.detail = 'Recorded rating is below E. Check the minimum energy efficiency standard and whether an exemption applies.'
        r.verify = true
      }
    }
    out.push(r)
  }

  // --- Licensing
  if (p.is_licensable_hmo) {
    const rec = latest(ctx.records, 'hmo_licence')
    const r = base('hmo_licence', 'HMO licence', 'property', null, [S.hmo])
    r.recordAs = { label: 'Record HMO licence', validityMonths: 60, asksExpiry: true }
    r.verify = true
    if (!rec) {
      r.state = 'missing'
      r.headline = 'No HMO licence recorded'
      r.detail = 'Large HMOs need a licence from the council. Record the licence and its end date.'
    } else {
      r.record = rec
      r.lastDoneOn = rec.done_on
      r.expiresOn = rec.expires_on ?? addMonths(rec.done_on, 60)
      r.state = expiryState(r.expiresOn, today)
      r.headline = `Licence ends ${formatDate(r.expiresOn)}`
    }
    out.push(r)
  }
  if (p.selective_licence_area) {
    const rec = latest(ctx.records, 'selective_licence')
    const r = base('selective_licence', 'Selective licence', 'property', null, [S.selective])
    r.recordAs = { label: 'Record selective licence', validityMonths: 60, asksExpiry: true }
    r.verify = true
    if (!rec) {
      r.state = 'missing'
      r.headline = 'No selective licence recorded'
      r.detail = 'Your council runs selective licensing for this area. Record the licence and its end date.'
    } else {
      r.record = rec
      r.lastDoneOn = rec.done_on
      r.expiresOn = rec.expires_on ?? addMonths(rec.done_on, 60)
      r.state = expiryState(r.expiresOn, today)
      r.headline = `Licence ends ${formatDate(r.expiresOn)}`
    }
    out.push(r)
  }

  // --- Landlord database registration (Renters' Rights Act). Opening by region.
  {
    const rec = latest(ctx.records, 'prs_database')
    const r = base('prs_database', 'Landlord database registration', 'property', null, [S.prsDb, S.rraAct])
    r.recordAs = { label: 'Record registration', validityMonths: null, asksExpiry: true }
    r.verify = true
    if (rec) {
      r.record = rec
      r.lastDoneOn = rec.done_on
      r.expiresOn = rec.expires_on
      r.state = expiryState(rec.expires_on, today)
      r.headline = `Registered ${formatDate(rec.done_on)}${rec.reference ? ` · ${rec.reference}` : ''}`
    } else {
      r.state = 'info'
      r.headline = 'Register when the service opens in your area'
      r.detail =
        'The government is opening the "Register your rental property" service region by region. Check the guidance for when your area opens, then record your registration reference here.'
    }
    out.push(r)
  }

  // --- Tenancy-level obligations
  for (const t of activeTenancies(ctx)) {
    // smoke & CO alarms checked on the day the tenancy starts
    {
      const rec = latest(ctx.records, 'alarms_check', t.id)
      const r = base('alarms_check', 'Smoke and CO alarms checked at start', 'tenancy', t.id, [S.alarms])
      r.recordAs = { label: 'Record alarm check', validityMonths: null, asksExpiry: false }
      r.dueOn = t.start_date
      if (rec) {
        r.record = rec
        r.lastDoneOn = rec.done_on
        r.state = rec.done_on === t.start_date ? 'ok' : 'attention'
        r.headline = `Checked ${formatDate(rec.done_on)}`
        r.detail =
          rec.done_on === t.start_date ? 'Recorded on the tenancy start date.'
          : `The regulations require alarms to be checked on the day the tenancy starts (${formatDate(t.start_date)}); this record is dated differently.`
      } else {
        r.state = daysBetween(today, t.start_date) > 0 ? 'due_soon' : 'missing'
        r.headline = 'No start-of-tenancy alarm check recorded'
        r.detail = 'Record that smoke alarms (each storey) and CO alarms (rooms with a fixed combustion appliance, excluding gas cookers) were working on day one.'
      }
      out.push(r)
    }

    // right to rent check before the tenancy starts
    {
      const rec = latest(ctx.records, 'right_to_rent', t.id)
      const r = base('right_to_rent', 'Right to rent checks', 'tenancy', t.id, [S.r2r])
      r.recordAs = { label: 'Record right to rent check', validityMonths: null, asksExpiry: true }
      r.dueOn = t.start_date
      r.verify = true
      if (rec) {
        r.record = rec
        r.lastDoneOn = rec.done_on
        r.expiresOn = rec.expires_on
        r.state = rec.done_on > t.start_date ? 'attention' : rec.expires_on ? expiryState(rec.expires_on, today) : 'ok'
        r.headline = rec.expires_on ? `Checked ${formatDate(rec.done_on)} · follow-up by ${formatDate(rec.expires_on)}` : `Checked ${formatDate(rec.done_on)}`
        r.detail = rec.done_on > t.start_date ? 'This check is dated after the tenancy started. Checks must be made before the tenancy starts.' : ''
      } else {
        r.state = daysBetween(today, t.start_date) > 0 ? 'due_soon' : 'missing'
        r.headline = 'No right to rent check recorded'
        r.detail = 'Record the check for every adult who will live in the property (time-limited permissions need a follow-up check).'
      }
      out.push(r)
    }

    // deposit protection and prescribed information within 30 days of receipt
    if (t.deposit_amount_pence > 0) {
      const received = t.deposit_received_on
      const due = received ? addDays(received, 30) : null
      for (const [key, title] of [
        ['deposit_protection', 'Deposit protected in an approved scheme'],
        ['deposit_prescribed_info', 'Deposit prescribed information given'],
      ] as const) {
        const rec = latest(ctx.records, key, t.id)
        const del = key === 'deposit_prescribed_info' ? deliveryFor(ctx, t.id, key, null) : undefined
        const r = base(key, title, 'tenancy', t.id, [S.deposit, S.depositAct])
        r.recordAs = { label: key === 'deposit_protection' ? 'Record protection' : 'Record prescribed information', validityMonths: null, asksExpiry: false }
        r.dueOn = due
        const doneOn = rec?.done_on ?? (del ? (del.declared_delivered_at ?? del.made_available_at ?? del.created_at).slice(0, 10) : null)
        if (!received) {
          r.state = 'attention'
          r.headline = 'Deposit receipt date not recorded'
          r.detail = 'Add the date you received the deposit so the 30-day deadline can be tracked.'
        } else if (doneOn) {
          r.record = rec
          r.lastDoneOn = doneOn
          r.state = due && doneOn <= due ? 'ok' : 'attention'
          r.headline = `Recorded ${formatDate(doneOn)}`
          r.detail = due && doneOn > due
            ? `Recorded more than 30 days after the deposit was received (${formatDate(received)}). Take advice on the consequences.`
            : ''
        } else {
          r.state = due && daysBetween(today, due) < 0 ? 'overdue' : 'due_soon'
          r.headline = `Due by ${formatDate(due)}`
          r.detail = key === 'deposit_protection'
            ? 'Protect the deposit with DPS, mydeposits or TDS within 30 days of receiving it.'
            : 'Give the tenant the prescribed information within 30 days of receiving the deposit.'
        }
        if (key === 'deposit_prescribed_info') {
          r.delivery = { required: true, state: del ? 'recorded' : 'missing', dueOn: due, purpose: 'Deposit prescribed information' }
        }
        out.push(r)
      }
    }

    // Renters' Rights Act information sheet for tenancies that existed before 1 May 2026
    if (t.start_date < RRA_COMMENCEMENT) {
      const del = deliveryFor(ctx, t.id, 'rra_information_sheet', null)
      const rec = latest(ctx.records, 'rra_information_sheet', t.id)
      const r = base('rra_information_sheet', "Renters' Rights Act information sheet", 'tenancy', t.id, [S.rra, S.rraAct])
      r.recordAs = { label: 'Record that it was given', validityMonths: null, asksExpiry: false }
      r.dueOn = RRA_INFO_SHEET_DEADLINE
      r.delivery = { required: true, state: del || rec ? 'recorded' : 'missing', dueOn: RRA_INFO_SHEET_DEADLINE, purpose: "Renters' Rights Act information sheet" }
      const doneOn = rec?.done_on ?? (del ? (del.declared_delivered_at ?? del.made_available_at ?? del.created_at).slice(0, 10) : null)
      if (doneOn) {
        r.lastDoneOn = doneOn
        r.record = rec
        r.state = doneOn <= RRA_INFO_SHEET_DEADLINE ? 'ok' : 'attention'
        r.headline = `Given ${formatDate(doneOn)}`
        r.detail = doneOn > RRA_INFO_SHEET_DEADLINE ? 'Recorded after the 31 May 2026 deadline.' : ''
      } else {
        r.state = daysBetween(today, RRA_INFO_SHEET_DEADLINE) < 0 ? 'overdue' : 'due_soon'
        r.headline = `Deadline was ${formatDate(RRA_INFO_SHEET_DEADLINE)}`
        r.detail = 'Tenancies that began before 1 May 2026 must be given the government information sheet. Share the official PDF through the portal so delivery is recorded.'
      }
      out.push(r)
    } else {
      // written terms for tenancies that begin on or after 1 May 2026
      const del = deliveryFor(ctx, t.id, 'written_statement', null)
      const rec = latest(ctx.records, 'written_statement', t.id)
      const r = base('written_statement', 'Written statement of terms', 'tenancy', t.id, [S.rra, S.rraAct])
      r.recordAs = { label: 'Record that it was given', validityMonths: null, asksExpiry: false }
      r.dueOn = t.start_date
      r.verify = true
      r.delivery = { required: true, state: del || rec ? 'recorded' : 'missing', dueOn: t.start_date, purpose: 'Written statement of tenancy terms' }
      const doneOn = rec?.done_on ?? (del ? (del.declared_delivered_at ?? del.made_available_at ?? del.created_at).slice(0, 10) : null)
      if (doneOn) {
        r.lastDoneOn = doneOn
        r.record = rec
        r.state = 'ok'
        r.headline = `Given ${formatDate(doneOn)}`
      } else {
        r.state = daysBetween(today, t.start_date) > 0 ? 'due_soon' : 'missing'
        r.headline = 'No written statement recorded'
        r.detail = 'Tenancies starting from 1 May 2026 need key terms in writing. Check GOV.UK for exactly what it must include, then share it through the portal.'
      }
      out.push(r)
    }
  }

  return out
}

/**
 * Checks on a proposed rent increase under the section 13 (Form 4A) process.
 * Returns plain-English warnings; never a legal conclusion.
 */
export function rentIncreaseWarnings(args: {
  tenancyStart: string
  lastIncreaseEffective: string | null
  effectiveFrom: string
  noticeServedOn: string | null
}): string[] {
  const w: string[] = []
  if (args.effectiveFrom >= RRA_COMMENCEMENT) {
    if (!args.noticeServedOn) w.push('Record when the Form 4A (section 13) notice was served, and attach it.')
    else if (args.effectiveFrom < addMonths(args.noticeServedOn, 2))
      w.push('Less than two months between serving the notice and the new rent taking effect.')
    if (args.lastIncreaseEffective && args.effectiveFrom < addMonths(args.lastIncreaseEffective, 12))
      w.push('Less than a year since the last recorded increase took effect.')
  }
  return w
}

export function evaluate(ctx: Ctx): RuleResult[] {
  switch (ctx.property.jurisdiction) {
    case 'england':
      return evaluateEngland(ctx)
    default:
      return []
  }
}

export const RECORDABLE_RULES: { key: string; title: string; scope: RuleScope }[] = [
  { key: 'gas_safety', title: 'Gas safety check', scope: 'property' },
  { key: 'eicr', title: 'Electrical safety report (EICR)', scope: 'property' },
  { key: 'epc', title: 'Energy Performance Certificate', scope: 'property' },
  { key: 'hmo_licence', title: 'HMO licence', scope: 'property' },
  { key: 'selective_licence', title: 'Selective licence', scope: 'property' },
  { key: 'prs_database', title: 'Landlord database registration', scope: 'property' },
  { key: 'alarms_check', title: 'Smoke and CO alarms checked', scope: 'tenancy' },
  { key: 'right_to_rent', title: 'Right to rent check', scope: 'tenancy' },
  { key: 'deposit_protection', title: 'Deposit protected', scope: 'tenancy' },
  { key: 'deposit_prescribed_info', title: 'Deposit prescribed information', scope: 'tenancy' },
  { key: 'rra_information_sheet', title: "Renters' Rights Act information sheet", scope: 'tenancy' },
  { key: 'written_statement', title: 'Written statement of terms', scope: 'tenancy' },
]

export const DELIVERY_PURPOSES: { rule: string | null; label: string }[] = [
  { rule: 'gas_safety', label: 'Gas safety record (copy for tenant)' },
  { rule: 'eicr', label: 'Electrical safety report (copy for tenant)' },
  { rule: 'epc', label: 'Energy Performance Certificate' },
  { rule: 'deposit_prescribed_info', label: 'Deposit prescribed information' },
  { rule: 'rra_information_sheet', label: "Renters' Rights Act information sheet" },
  { rule: 'written_statement', label: 'Written statement of tenancy terms' },
  { rule: null, label: 'Rent increase notice (Form 4A)' },
  { rule: null, label: 'Possession notice (Form 3A)' },
  { rule: null, label: 'Tenancy agreement' },
  { rule: null, label: 'Inventory / check-in report' },
  { rule: null, label: 'Other document' },
]
