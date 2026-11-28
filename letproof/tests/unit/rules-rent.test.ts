import { describe, expect, it } from 'vitest'
import { addMonths } from '../../src/lib/dates'
import { arrears, dueDates, statement } from '../../src/lib/rent'
import { evaluateEngland, rentIncreaseWarnings } from '../../src/lib/rules/england'
import type { ComplianceRecord, Delivery, Property, RentPayment, Tenancy } from '../../src/lib/types'

const property: Property = {
  id: 'p', workspace_id: 'w', jurisdiction: 'england', nickname: '', address_line1: '1 High St', address_line2: '',
  town: 'Leeds', postcode: 'LS1 1AA', property_type: 'house', has_gas: true, has_combustion_appliance: true, storeys: 2,
  is_licensable_hmo: false, selective_licence_area: false, ledger_head_seq: 0, ledger_head_hash: null, archived_at: null,
  created_at: '2026-01-01',
}
const tenancy = (o: Partial<Tenancy> = {}): Tenancy => ({
  id: 't', property_id: 'p', workspace_id: 'w', label: '', start_date: '2026-01-31', end_date: null, status: 'active',
  rent_amount_pence: 100000, rent_frequency: 'monthly', rent_due_day: 31, deposit_amount_pence: 115000,
  deposit_received_on: '2026-01-20', deposit_scheme: 'dps', portal_token: 'x', portal_enabled: true, created_at: '', ...o,
})
const rec = (o: Partial<ComplianceRecord>): ComplianceRecord => ({
  id: Math.random().toString(), property_id: 'p', tenancy_id: null, rule_key: '', done_on: '', expires_on: null,
  reference: '', details: {}, document_id: null, ai_extracted: false, event_id: null, created_at: '2026-01-01', ...o,
})
const pay = (amount: number, paid_on: string, voided = false): RentPayment => ({
  id: paid_on + amount, tenancy_id: 't', amount_pence: amount, paid_on, method: 'bank_transfer', reference: '',
  voided_at: voided ? '2026-06-01' : null, void_reason: null, event_id: null, created_at: '',
})

describe('dates', () => {
  it('clamps month-ends', () => {
    expect(addMonths('2026-01-31', 1)).toBe('2026-02-28')
    expect(addMonths('2026-01-31', 2, 31)).toBe('2026-03-31')
    expect(addMonths('2028-01-31', 1)).toBe('2028-02-29')
  })
})

describe('rent', () => {
  it('monthly schedule keeps the start day across short months', () => {
    expect(dueDates(tenancy(), '2026-04-30')).toEqual(['2026-01-31', '2026-02-28', '2026-03-31', '2026-04-30'])
  })
  it('weekly schedule and end date', () => {
    expect(dueDates(tenancy({ rent_frequency: 'weekly', start_date: '2026-03-02', end_date: '2026-03-20' }), '2026-12-31'))
      .toEqual(['2026-03-02', '2026-03-09', '2026-03-16'])
  })
  it('arrears ignore voided payments and compute months owed', () => {
    const a = arrears(tenancy(), [], [pay(100000, '2026-01-31'), pay(100000, '2026-03-01', true)], '2026-04-30')
    expect(a.totalDue).toBe(400000)
    expect(a.totalPaid).toBe(100000)
    expect(a.balance).toBe(300000)
    expect(a.monthsOwed).toBe(3)
  })
  it('rent changes apply from their effective date', () => {
    const a = arrears(tenancy(), [{ id: 'c', tenancy_id: 't', effective_from: '2026-03-15', amount_pence: 120000 }], [], '2026-04-30')
    expect(a.totalDue).toBe(100000 + 100000 + 120000 + 120000)
  })
  it('statement has a running balance', () => {
    const s = statement(tenancy(), [], [pay(50000, '2026-02-01')], '2026-02-28')
    expect(s.map((r) => r.balance)).toEqual([100000, 50000, 150000])
  })
})

describe('england rules', () => {
  const ctx = (o: { records?: ComplianceRecord[]; deliveries?: Delivery[]; t?: Partial<Tenancy>; p?: Partial<Property> } = {}) => ({
    property: { ...property, ...o.p }, tenancies: [tenancy(o.t)], records: o.records ?? [], deliveries: o.deliveries ?? [], today: '2026-11-28',
  })

  it('missing gas certificate on a let property is overdue; no gas = no gas rule', () => {
    expect(evaluateEngland(ctx()).find((r) => r.key === 'gas_safety')?.state).toBe('overdue')
    expect(evaluateEngland(ctx({ p: { has_gas: false } })).find((r) => r.key === 'gas_safety')).toBeUndefined()
  })

  it('gas certificate expiry is 12 months, copy due within 28 days', () => {
    const r = evaluateEngland(ctx({ records: [rec({ rule_key: 'gas_safety', done_on: '2026-02-01' })] }))
    const gas = r.find((x) => x.key === 'gas_safety')!
    expect(gas.expiresOn).toBe('2027-02-01')
    expect(gas.state).toBe('ok')
    const copy = r.find((x) => x.key === 'gas_safety_copy')!
    expect(copy.dueOn).toBe('2026-03-01')
    expect(copy.state).toBe('overdue')
  })

  it('gas copy satisfied by a delivery after the check', () => {
    const del: Delivery = { id: 'd', tenancy_id: 't', property_id: 'p', document_id: 'doc', purpose: '', rule_key: 'gas_safety', method: 'portal',
      declared_delivered_at: null, made_available_at: '2026-02-03T10:00:00Z', first_opened_at: null, acknowledged_at: null, acknowledged_by: null, created_at: '2026-02-03' }
    const r = evaluateEngland(ctx({ records: [rec({ rule_key: 'gas_safety', done_on: '2026-02-01' })], deliveries: [del] }))
    expect(r.find((x) => x.key === 'gas_safety_copy')!.state).toBe('ok')
  })

  it('deposit protected after 30 days is flagged for attention, not marked ok', () => {
    const r = evaluateEngland(ctx({ records: [rec({ rule_key: 'deposit_protection', tenancy_id: 't', done_on: '2026-03-01' })] }))
    expect(r.find((x) => x.key === 'deposit_protection')!.state).toBe('attention')
  })

  it('pre-May-2026 tenancy needs the RRA information sheet; later tenancy needs written terms', () => {
    expect(evaluateEngland(ctx()).find((r) => r.key === 'rra_information_sheet')?.state).toBe('overdue')
    const later = evaluateEngland(ctx({ t: { start_date: '2026-06-01' } }))
    expect(later.find((r) => r.key === 'rra_information_sheet')).toBeUndefined()
    expect(later.find((r) => r.key === 'written_statement')).toBeDefined()
  })

  it('EPC band F is flagged', () => {
    const r = evaluateEngland(ctx({ records: [rec({ rule_key: 'epc', done_on: '2020-01-01', details: { band: 'f' } })] }))
    expect(r.find((x) => x.key === 'epc')!.state).toBe('attention')
  })

  it('rent increase warnings', () => {
    expect(rentIncreaseWarnings({ tenancyStart: '2025-01-01', lastIncreaseEffective: '2026-06-01', effectiveFrom: '2026-12-01', noticeServedOn: '2026-11-01' }))
      .toHaveLength(2)
    expect(rentIncreaseWarnings({ tenancyStart: '2025-01-01', lastIncreaseEffective: null, effectiveFrom: '2027-02-01', noticeServedOn: '2026-11-20' }))
      .toHaveLength(0)
  })
})
