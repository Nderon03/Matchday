// Runs against the local Supabase stack (`npx supabase start`). Skipped if it is not running.
import { execFileSync } from 'node:child_process'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { beforeAll, describe, expect, it } from 'vitest'
import { sha256Hex } from '../../src/lib/integrity/hash'

const URL = process.env.SUPABASE_URL ?? 'http://127.0.0.1:54321'
const ANON = process.env.SUPABASE_ANON_KEY ?? 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SERVICE = process.env.SUPABASE_SERVICE_ROLE_KEY ?? 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'
const DB = process.env.DB_URL ?? 'postgresql://postgres:postgres@127.0.0.1:54322/postgres'

const up = await fetch(`${URL}/auth/v1/health`, { headers: { apikey: ANON } }).then((r) => r.ok).catch(() => false)
const d = up ? describe : describe.skip

function psql(sql: string): string {
  return execFileSync('psql', [DB, '-v', 'ON_ERROR_STOP=1', '-tAc', sql], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
}
function psqlFails(sql: string): string {
  try {
    psql(sql)
    return ''
  } catch (e) {
    return String((e as { stderr?: string }).stderr ?? e)
  }
}

async function newUser(name: string): Promise<SupabaseClient> {
  const c = createClient(URL, ANON, { auth: { persistSession: false } })
  const email = `${name}-${crypto.randomUUID().slice(0, 8)}@example.test`
  const { error } = await c.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { full_name: name } } })
  if (error) throw error
  return c
}

const anon = createClient(URL, ANON, { auth: { persistSession: false } })
const admin = createClient(URL, SERVICE, { auth: { persistSession: false } })

d('database: isolation, append-only evidence, ledger integrity', () => {
  let alice: SupabaseClient, bob: SupabaseClient
  let aliceWs: string, bobWs: string
  let propertyId: string, tenancyId: string, portalToken: string

  beforeAll(async () => {
    alice = await newUser('Alice')
    bob = await newUser('Bob')
    aliceWs = (await alice.rpc('my_workspace')).data.workspace.id
    bobWs = (await bob.rpc('my_workspace')).data.workspace.id
  })

  it('creates a personal workspace on sign-up', () => {
    expect(aliceWs).toBeTruthy()
    expect(aliceWs).not.toBe(bobWs)
  })

  it('creates a property with a sealed ledger-opened event, and enforces the free quota', async () => {
    const { data, error } = await alice.rpc('create_property', {
      p_workspace: aliceWs, p_nickname: 'Flat 2', p_line1: '2 Mill Lane', p_line2: '', p_town: 'Leeds', p_postcode: 'ls6 2aa',
      p_type: 'flat', p_has_gas: true, p_has_combustion: true, p_storeys: 1, p_hmo: false, p_selective: false,
    })
    expect(error).toBeNull()
    propertyId = data.id
    expect(data.postcode).toBe('LS6 2AA')
    const second = await alice.rpc('create_property', {
      p_workspace: aliceWs, p_nickname: '', p_line1: '3 Mill Lane', p_line2: '', p_town: 'Leeds', p_postcode: 'LS6 2AB',
      p_type: 'house', p_has_gas: true, p_has_combustion: true, p_storeys: 2, p_hmo: false, p_selective: false,
    })
    expect(second.error?.message).toMatch(/PROPERTY_LIMIT/)
  })

  it('another user cannot see or write to the property', async () => {
    const { data } = await bob.from('properties').select('*').eq('id', propertyId)
    expect(data).toEqual([])
    const { error } = await bob.rpc('record_event', {
      p_property: propertyId, p_tenancy: null, p_kind: 'note', p_title: 'sneaky', p_body: '', p_data: {}, p_docs: [], p_occurred: null,
    })
    expect(error?.message).toMatch(/not permitted/)
    const ev = await bob.from('evidence_events').select('*').eq('property_id', propertyId)
    expect(ev.data).toEqual([])
  })

  it('creates a tenancy with tenants and records events in sequence', async () => {
    const { data, error } = await alice.rpc('create_tenancy', {
      p_property: propertyId, p_label: '', p_start: '2026-01-31', p_end: null, p_rent_pence: 95000, p_frequency: 'monthly',
      p_due_day: 31, p_deposit_pence: 100000, p_deposit_received: '2026-01-25', p_deposit_scheme: 'dps',
      p_tenants: [{ full_name: 'Tom Tenant', email: 'tom@example.test' }, { full_name: 'Tess Tenant' }],
    })
    expect(error).toBeNull()
    tenancyId = data.id
    portalToken = data.portal_token
    const note = await alice.rpc('record_event', {
      p_property: propertyId, p_tenancy: tenancyId, p_kind: 'inspection', p_title: 'Check-in inspection',
      p_body: 'All rooms clean. "Quoted" text, unicode — £ ✓, newline\nand tab\t.', p_data: { inspection_type: 'check_in' },
      p_docs: [], p_occurred: '2026-01-31T10:00:00Z',
    })
    expect(note.error).toBeNull()
    expect(note.data.seq).toBe(3)
    const pay = await alice.rpc('record_rent_payment', { p_tenancy: tenancyId, p_amount: 95000, p_paid_on: '2026-01-31', p_method: 'bank_transfer', p_reference: 'JAN' })
    expect(pay.error).toBeNull()
  })

  it('rejects future occurred_at and unsupported kinds', async () => {
    const f = await alice.rpc('record_event', { p_property: propertyId, p_tenancy: tenancyId, p_kind: 'note', p_title: 'x', p_body: '', p_data: {}, p_docs: [], p_occurred: '2099-01-01T00:00:00Z' })
    expect(f.error?.message).toMatch(/future/)
    const k = await alice.rpc('record_event', { p_property: propertyId, p_tenancy: tenancyId, p_kind: 'rent_payment', p_title: 'x', p_body: '', p_data: {}, p_docs: [], p_occurred: null })
    expect(k.error?.message).toMatch(/unsupported/)
  })

  it('hashes can be recomputed independently and links are intact', async () => {
    const { data: events } = await alice.from('evidence_events').select('*').eq('property_id', propertyId).order('seq')
    expect(events!.length).toBeGreaterThanOrEqual(4)
    let prev: string | null = null
    for (const e of events!) {
      expect(await sha256Hex(e.canonical)).toBe(e.hash)
      const c = JSON.parse(e.canonical)
      expect(c.prev).toBe(prev)
      expect(c.seq).toBe(e.seq)
      expect(c.recorded_at).toMatch(/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{6}Z$/)
      prev = e.hash
    }
    const v = await alice.rpc('verify_ledger', { p_property: propertyId })
    expect(v.data.ok).toBe(true)
  })

  it('clients cannot insert, update or delete evidence directly', async () => {
    const ins = await alice.from('evidence_events').insert({ property_id: propertyId, kind: 'note', nature: 'original', title: 'forged', actor_type: 'member', actor_label: 'x', occurred_at: new Date().toISOString(), recorded_at: new Date().toISOString(), canonical: '', hash: '0'.repeat(64), seq: 99, workspace_id: aliceWs })
    expect(ins.error).not.toBeNull()
    const upd = await alice.from('evidence_events').update({ title: 'changed' }).eq('property_id', propertyId).select()
    expect(upd.error !== null || (upd.data ?? []).length === 0).toBe(true)
    const del = await alice.from('evidence_events').delete().eq('property_id', propertyId).select()
    expect(del.error !== null || (del.data ?? []).length === 0).toBe(true)
  })

  it('even the database owner cannot update or delete evidence outside an audited purge', () => {
    expect(psqlFails(`update public.evidence_events set title='x' where property_id='${propertyId}'`)).toMatch(/append-only/)
    expect(psqlFails(`delete from public.evidence_events where property_id='${propertyId}'`)).toMatch(/cannot be deleted/)
  })

  it('verification detects tampering done by bypassing the triggers', async () => {
    psql(`begin; set local session_replication_role = replica;
          update public.evidence_events set body = body || ' (edited)' where property_id='${propertyId}' and seq = 3; commit;`)
    const v1 = await alice.rpc('verify_ledger', { p_property: propertyId })
    expect(v1.data.ok).toBe(false)
    expect(v1.data.problem).toMatch(/differ from the sealed record at #3/)
    psql(`begin; set local session_replication_role = replica;
          update public.evidence_events set canonical = replace(canonical, 'All rooms clean', 'All rooms dirty') where property_id='${propertyId}' and seq = 3; commit;`)
    const v2 = await alice.rpc('verify_ledger', { p_property: propertyId })
    expect(v2.data.ok).toBe(false)
    expect(v2.data.problem).toMatch(/hash mismatch at #3/)
    // restore so later tests run on a valid ledger
    psql(`begin; set local session_replication_role = replica;
          update public.evidence_events set canonical = replace(canonical, 'All rooms dirty', 'All rooms clean'),
            body = replace(body, ' (edited)', '') where property_id='${propertyId}' and seq = 3; commit;`)
    expect((await alice.rpc('verify_ledger', { p_property: propertyId })).data.ok).toBe(true)
  })

  it('annotations reference originals without changing them', async () => {
    const { data: ev } = await alice.from('evidence_events').select('*').eq('property_id', propertyId).eq('seq', 3).single()
    const a = await alice.rpc('annotate_event', { p_event: ev.id, p_type: 'correction', p_body: 'Kitchen had a small stain.' })
    expect(a.error).toBeNull()
    expect(a.data.nature).toBe('annotation')
    expect(a.data.annotates).toBe(ev.id)
    const again = await alice.from('evidence_events').select('hash').eq('id', ev.id).single()
    expect(again.data!.hash).toBe(ev.hash)
  })

  it('anonymous users see nothing without a portal token', async () => {
    for (const t of ['properties', 'tenancies', 'evidence_events', 'documents', 'tenants']) {
      const { data } = await anon.from(t).select('*')
      expect(data ?? []).toEqual([])
    }
    const bad = await anon.rpc('portal_get', { p_token: crypto.randomUUID() })
    expect(bad.error?.message).toMatch(/PORTAL_NOT_FOUND/)
  })

  it('tenant portal: view, report a repair (tenant-attributed event), message, and receipts', async () => {
    const g = await anon.rpc('portal_get', { p_token: portalToken })
    expect(g.error).toBeNull()
    expect(g.data.tenants).toEqual(['Tom Tenant', 'Tess Tenant'])
    expect(g.data.property.postcode).toBe('LS6 2AA')
    const wrongName = await anon.rpc('portal_report_repair', { p_token: portalToken, p_name: 'Mallory', p_title: 'x', p_description: '', p_location: '', p_priority: 'routine', p_docs: [] })
    expect(wrongName.error?.message).toMatch(/choose your name/)
    const r = await anon.rpc('portal_report_repair', { p_token: portalToken, p_name: 'Tom Tenant', p_title: 'Boiler not heating', p_description: 'No hot water since Monday', p_location: 'Kitchen', p_priority: 'urgent', p_docs: [] })
    expect(r.error).toBeNull()
    expect(r.data.hash).toMatch(/^[0-9a-f]{64}$/)
    const m = await anon.rpc('portal_send_message', { p_token: portalToken, p_name: 'Tess Tenant', p_body: 'Can someone come Thursday?', p_docs: [] })
    expect(m.error).toBeNull()
    const g2 = await anon.rpc('portal_get', { p_token: portalToken })
    expect(g2.data.repairs[0].title).toBe('Boiler not heating')
    expect(g2.data.receipts.length).toBe(2)
    const { data: ev } = await alice.from('evidence_events').select('*').eq('seq', r.data.seq).eq('property_id', propertyId).single()
    expect(ev.actor_type).toBe('tenant')
    expect(ev.actor_label).toBe('Tom Tenant (tenant, via portal)')
    // landlord updates the repair; tenant sees it
    const rep = await alice.from('repair_requests').select('id').eq('tenancy_id', tenancyId).single()
    const u = await alice.rpc('update_repair_status', { p_repair: rep.data!.id, p_status: 'scheduled', p_note: 'Engineer booked Thursday 9am', p_docs: [], p_occurred: null })
    expect(u.error).toBeNull()
    const g3 = await anon.rpc('portal_get', { p_token: portalToken })
    expect(g3.data.repairs[0].status).toBe('scheduled')
    expect(g3.data.repairs[0].updates.length).toBe(2)
  })

  it('portal token rotation locks out the old link', async () => {
    const r = await alice.rpc('rotate_portal_token', { p_tenancy: tenancyId })
    expect(r.error).toBeNull()
    expect((await anon.rpc('portal_get', { p_token: portalToken })).error?.message).toMatch(/PORTAL_NOT_FOUND/)
    portalToken = r.data
    expect((await anon.rpc('portal_get', { p_token: portalToken })).error).toBeNull()
  })

  it('bundles: locked on free plan, unlocked by a credit, publicly verifiable by code', async () => {
    const { data: events } = await alice.from('evidence_events').select('id').eq('property_id', propertyId)
    const ids = events!.map((e) => e.id)
    const locked = await alice.rpc('register_bundle', { p_property: propertyId, p_tenancy: tenancyId, p_purpose: 'full_record', p_event_ids: ids })
    expect(locked.error?.message).toMatch(/BUNDLE_LOCKED/)
    await admin.from('workspaces').update({ bundle_credits: 1 }).eq('id', aliceWs)
    const ok = await alice.rpc('register_bundle', { p_property: propertyId, p_tenancy: tenancyId, p_purpose: 'full_record', p_event_ids: ids })
    expect(ok.error).toBeNull()
    expect(ok.data.paid_with).toBe('credit')
    const ws = await alice.rpc('my_workspace')
    expect(ws.data.workspace.bundle_credits).toBe(0)
    const pub = await anon.rpc('public_verify_bundle', { p_code: ok.data.code.toLowerCase() })
    expect(pub.data.found).toBe(true)
    expect(pub.data.ledger_intact).toBe(true)
    expect(pub.data.events.length).toBe(ids.length)
    expect(JSON.stringify(pub.data)).not.toMatch(/Mill Lane|Tom Tenant|Boiler/) // no content leaks
    const bobTry = await bob.rpc('register_bundle', { p_property: propertyId, p_tenancy: tenancyId, p_purpose: 'full_record', p_event_ids: ids })
    expect(bobTry.error).not.toBeNull()
  })

  it('members cannot change their plan, quota or admin flag', async () => {
    const w = await alice.from('workspaces').update({ plan: 'portfolio', property_quota: 99 }).eq('id', aliceWs).select()
    expect(w.error).not.toBeNull()
    const p = await alice.from('profiles').update({ is_admin: true }).neq('id', '00000000-0000-0000-0000-000000000000').select()
    expect(p.error).not.toBeNull()
    expect((await alice.rpc('admin_stats')).error?.message).toMatch(/not permitted/)
  })

  it('voiding a payment requires a reason and leaves the original in the ledger', async () => {
    const { data: pays } = await alice.from('rent_payments').select('*').eq('tenancy_id', tenancyId)
    expect((await alice.rpc('void_rent_payment', { p_payment: pays![0].id, p_reason: '' })).error).not.toBeNull()
    const v = await alice.rpc('void_rent_payment', { p_payment: pays![0].id, p_reason: 'Entered twice' })
    expect(v.error).toBeNull()
    const orig = await alice.from('evidence_events').select('id').eq('id', pays![0].event_id).single()
    expect(orig.data).not.toBeNull()
  })

  it('owner erasure removes the ledger and is logged; others cannot erase', async () => {
    expect((await bob.rpc('purge_property', { p_property: propertyId, p_confirm: 'LS6 2AA' })).error).not.toBeNull()
    expect((await alice.rpc('purge_property', { p_property: propertyId, p_confirm: 'wrong' })).error?.message).toMatch(/confirmation/)
    const r = await alice.rpc('purge_property', { p_property: propertyId, p_confirm: 'LS6 2AA' })
    expect(r.error).toBeNull()
    expect(r.data.events_erased).toBeGreaterThan(5)
    expect(psql(`select count(*) from public.evidence_events where property_id='${propertyId}'`)).toBe('0')
    expect(psql(`select count(*) from public.erasure_log where target_id='${propertyId}'`)).toBe('1')
  })
})
