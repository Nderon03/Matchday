// Rent schedule and running balance. Pure functions, unit tested.
// Assumption shown to users: rent is due in advance on each due date from the tenancy start.

import { addDays, addMonths, parseDate } from './dates'
import type { RentChange, RentFrequency, RentPayment, Tenancy } from './types'

export type Charge = { date: string; amount: number }
export type StatementRow = {
  date: string
  type: 'charge' | 'payment'
  description: string
  debit: number
  credit: number
  balance: number
  paymentId?: string
}

const PERIOD_DAYS: Record<Exclude<RentFrequency, 'monthly'>, number> = { weekly: 7, fortnightly: 14, four_weekly: 28 }

export function rentOn(date: string, tenancy: Pick<Tenancy, 'rent_amount_pence'>, changes: RentChange[]): number {
  const applicable = changes.filter((c) => c.effective_from <= date).sort((a, b) => (a.effective_from < b.effective_from ? 1 : -1))
  return applicable[0]?.amount_pence ?? tenancy.rent_amount_pence
}

/**
 * Due dates from the tenancy start, in advance. Monthly rent falls on the start date's day of the month
 * (clamped in short months: a tenancy starting 31 Jan is due 28/29 Feb, then 31 Mar). Charges stop before
 * the end date. The day-of-month is taken from the start date so no partial first period is invented.
 */
export function dueDates(t: Pick<Tenancy, 'start_date' | 'end_date' | 'rent_frequency'>, upTo: string): string[] {
  const out: string[] = []
  const startDay = parseDate(t.start_date).getUTCDate()
  for (let i = 0; i < 2000; i++) {
    const d = t.rent_frequency === 'monthly' ? addMonths(t.start_date, i, startDay) : addDays(t.start_date, i * PERIOD_DAYS[t.rent_frequency])
    if (d > upTo) break
    if (t.end_date && d >= t.end_date && i > 0) break
    out.push(d)
  }
  return out
}

export function charges(t: Tenancy, changes: RentChange[], upTo: string): Charge[] {
  return dueDates(t, upTo).map((date) => ({ date, amount: rentOn(date, t, changes) }))
}

export function monthlyEquivalent(amount: number, f: RentFrequency): number {
  switch (f) {
    case 'monthly':
      return amount
    case 'weekly':
      return (amount * 52) / 12
    case 'fortnightly':
      return (amount * 26) / 12
    case 'four_weekly':
      return (amount * 13) / 12
  }
}

export function statement(t: Tenancy, changes: RentChange[], payments: RentPayment[], asOf: string): StatementRow[] {
  const rows: Omit<StatementRow, 'balance'>[] = [
    ...charges(t, changes, asOf).map((c) => ({ date: c.date, type: 'charge' as const, description: 'Rent due', debit: c.amount, credit: 0 })),
    ...payments
      .filter((p) => !p.voided_at && p.paid_on <= asOf)
      .map((p) => ({
        date: p.paid_on, type: 'payment' as const, description: `Payment received${p.reference ? ` – ${p.reference}` : ''}`,
        debit: 0, credit: p.amount_pence, paymentId: p.id,
      })),
  ].sort((a, b) => (a.date === b.date ? (a.type === 'charge' ? -1 : 1) : a.date < b.date ? -1 : 1))
  let bal = 0
  return rows.map((r) => {
    bal += r.debit - r.credit
    return { ...r, balance: bal }
  })
}

export type ArrearsSummary = {
  asOf: string
  totalDue: number
  totalPaid: number
  balance: number // positive = owed by tenant, negative = in credit
  currentRent: number
  monthsOwed: number
  lastPayment: RentPayment | null
  daysSinceLastPayment: number | null
}

export function arrears(t: Tenancy, changes: RentChange[], payments: RentPayment[], asOf: string): ArrearsSummary {
  const due = charges(t, changes, asOf).reduce((n, c) => n + c.amount, 0)
  const valid = payments.filter((p) => !p.voided_at && p.paid_on <= asOf)
  const paid = valid.reduce((n, p) => n + p.amount_pence, 0)
  const current = rentOn(asOf, t, changes)
  const last = [...valid].sort((a, b) => (a.paid_on < b.paid_on ? 1 : -1))[0] ?? null
  const balance = due - paid
  return {
    asOf, totalDue: due, totalPaid: paid, balance, currentRent: current,
    monthsOwed: balance > 0 ? Math.round((balance / monthlyEquivalent(current, t.rent_frequency)) * 100) / 100 : 0,
    lastPayment: last,
    daysSinceLastPayment: last ? Math.round((parseDate(asOf).getTime() - parseDate(last.paid_on).getTime()) / 86400000) : null,
  }
}
