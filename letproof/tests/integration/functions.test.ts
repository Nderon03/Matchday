// Exercises the Netlify function handlers directly against the local Supabase stack, with a local mock
// OpenTimestamps calendar (the real calendars are not reachable from CI sandboxes).
import { createServer, type Server } from 'node:http'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { sha256Hex, hexToBytes } from '../../src/lib/integrity/hash'
import { rootFromProof } from '../../src/lib/integrity/merkle'
import { parseOtsFile, summarise } from '../../src/lib/integrity/ots'

const URL = 'http://127.0.0.1:54321'
const ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SERVICE = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'
const up = await fetch(`${URL}/auth/v1/health`, { headers: { apikey: ANON } }).then((r) => r.ok).catch(() => false)
const d = up ? describe : describe.skip

Object.assign(process.env, { SUPABASE_URL: URL, SUPABASE_ANON_KEY: ANON, SUPABASE_SERVICE_ROLE_KEY: SERVICE, APP_URL: 'http://localhost:5173' })

const call = async (mod: string, payload: unknown, token?: string) => {
  const fn = (await import(`../../netlify/functions/${mod}.ts`)).default as (r: Request) => Promise<Response>
  const res = await fn(new Request(`http://local/api/${mod}`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(payload),
  }))
  return { status: res.status, body: res.status === 204 ? null : await res.json() }
}

let calendar: Server
let calendarUrl = ''

d('functions: uploads, downloads, portal delivery, anchoring', () => {
  let user: SupabaseClient, token = '', ws = '', propertyId = '', tenancyId = '', portalToken = ''
  const anon = createClient(URL, ANON, { auth: { persistSession: false } })
  const admin = createClient(URL, SERVICE, { auth: { persistSession: false } })

  beforeAll(async () => {
    calendar = createServer((req, res) => {
      const chunks: Buffer[] = []
      req.on('data', (c) => chunks.push(c))
      req.on('end', () => {
        if (req.method === 'POST' && req.url === '/digest') {
          const uri = calendarUrl
          const out = Buffer.from([0xf0, 4, 9, 9, 9, 9, 0x08, 0x00, ...hexToBytes('83dfe30d2ef90c8e'), uri.length + 1, uri.length, ...Buffer.from(uri)])
          res.writeHead(200, { 'content-type': 'application/octet-stream' }).end(out)
        } else res.writeHead(404).end()
      })
    })
    await new Promise<void>((r) => calendar.listen(0, '127.0.0.1', () => r()))
    const port = (calendar.address() as { port: number }).port
    calendarUrl = `http://127.0.0.1:${port}`
    process.env.OTS_CALENDARS = calendarUrl

    user = createClient(URL, ANON, { auth: { persistSession: false } })
    const email = `fn-${crypto.randomUUID().slice(0, 8)}@example.test`
    const { data } = await user.auth.signUp({ email, password: 'correct-horse-battery', options: { data: { full_name: 'Fiona Landlord' } } })
    token = data.session!.access_token
    ws = (await user.rpc('my_workspace')).data.workspace.id
    propertyId = (await user.rpc('create_property', { p_workspace: ws, p_nickname: '', p_line1: '9 Oak Road', p_line2: '', p_town: 'York', p_postcode: 'YO1 7AA', p_type: 'house', p_has_gas: true, p_has_combustion: true, p_storeys: 2, p_hmo: false, p_selective: false })).data.id
    const t = (await user.rpc('create_tenancy', { p_property: propertyId, p_label: '', p_start: '2026-03-01', p_end: null, p_rent_pence: 80000, p_frequency: 'monthly', p_due_day: 1, p_deposit_pence: 0, p_deposit_received: null, p_deposit_scheme: null, p_tenants: [{ full_name: 'Una Tenant' }] })).data
    tenancyId = t.id
    portalToken = t.portal_token
  })
  afterAll(() => calendar?.close())

  async function upload(file: Uint8Array, name: string, mime: string, opts: Record<string, unknown> = {}, tamper = false) {
    const sha = await sha256Hex(file)
    const intent = await call('upload-url', { property_id: propertyId, tenancy_id: tenancyId, filename: name, mime, size: file.length, sha256: sha, ...opts }, opts.portal_token ? undefined : token)
    expect(intent.status).toBe(200)
    const sent = tamper ? new Uint8Array([...file.slice(0, -1), 0]) : file
    const up = await anon.storage.from('evidence').uploadToSignedUrl(intent.body.path, intent.body.token, new Blob([sent as BlobPart], { type: mime }))
    expect(up.error).toBeNull()
    return call('finalize-upload', { intent_id: intent.body.intent_id, category: 'certificate', ...opts }, opts.portal_token ? undefined : token)
  }

  it('rejects unsupported types, oversize files and unauthenticated uploads', async () => {
    expect((await call('upload-url', { property_id: propertyId, filename: 'x.exe', mime: 'application/x-msdownload', size: 10, sha256: 'a'.repeat(64) }, token)).status).toBe(415)
    expect((await call('upload-url', { property_id: propertyId, filename: 'x.pdf', mime: 'application/pdf', size: 60 * 1024 * 1024, sha256: 'a'.repeat(64) }, token)).status).toBe(413)
    expect((await call('upload-url', { property_id: propertyId, filename: 'x.pdf', mime: 'application/pdf', size: 10, sha256: 'a'.repeat(64) })).status).toBe(401)
  })

  it('server re-hashes the stored file and seals a document_added event', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.4 fake gas safety record ' + crypto.randomUUID())
    const r = await upload(pdf, 'gas-2026.pdf', 'application/pdf')
    expect(r.status).toBe(200)
    expect(r.body.document.server_sha256).toBe(await sha256Hex(pdf))
    expect(r.body.event.seq).toBeGreaterThan(1)
  })

  it('refuses a file that changed between hashing and storage', async () => {
    const pdf = new TextEncoder().encode('%PDF-1.4 original content ' + crypto.randomUUID())
    const r = await upload(pdf, 'changed.pdf', 'application/pdf', {}, true)
    expect(r.status).toBe(422)
  })

  it('member download link is logged in the access log', async () => {
    const { data: doc } = await user.from('documents').select('id').eq('property_id', propertyId).limit(1).single()
    const r = await call('document-url', { document_id: doc!.id, download: true }, token)
    expect(r.status).toBe(200)
    expect(r.body.url).toMatch(/token=/)
    const { data: log } = await user.from('access_log').select('*').eq('target_id', doc!.id)
    expect(log!.some((l) => l.action === 'download_document')).toBe(true)
  })

  it('portal delivery: made available -> opened (server-observed) -> acknowledged', async () => {
    const { data: doc } = await user.from('documents').select('id').eq('property_id', propertyId).limit(1).single()
    const del = await user.rpc('create_delivery', { p_tenancy: tenancyId, p_document: doc!.id, p_purpose: 'Gas safety record (copy for tenant)', p_rule: 'gas_safety', p_method: 'portal', p_declared: null, p_note: '' })
    expect(del.error).toBeNull()
    expect(del.data.made_available_at).toBeTruthy()
    const early = await anon.rpc('portal_acknowledge', { p_token: portalToken, p_delivery: del.data.id, p_name: 'Una Tenant' })
    expect(early.error?.message).toMatch(/open the document/)
    const open = await call('portal-file', { portal_token: portalToken, delivery_id: del.data.id })
    expect(open.status).toBe(200)
    const ack = await anon.rpc('portal_acknowledge', { p_token: portalToken, p_delivery: del.data.id, p_name: 'Una Tenant' })
    expect(ack.error).toBeNull()
    const { data: d2 } = await user.from('deliveries').select('*').eq('id', del.data.id).single()
    expect(d2!.first_opened_at).toBeTruthy()
    expect(d2!.acknowledged_by).toBe('Una Tenant')
    const kinds = (await user.from('evidence_events').select('kind').eq('tenancy_id', tenancyId)).data!.map((e) => e.kind)
    expect(kinds).toEqual(expect.arrayContaining(['document_delivered', 'delivery_opened', 'delivery_acknowledged']))
  })

  it('tenant can upload through the portal and attach it to a repair report', async () => {
    const img = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...crypto.getRandomValues(new Uint8Array(64))])
    const r = await upload(img, 'leak.jpg', 'image/jpeg', { portal_token: portalToken, tenant_name: 'Una Tenant' })
    expect(r.status).toBe(200)
    expect(r.body.document.uploaded_by_type).toBe('tenant')
    const rep = await anon.rpc('portal_report_repair', { p_token: portalToken, p_name: 'Una Tenant', p_title: 'Leak under sink', p_description: '', p_location: 'Kitchen', p_priority: 'urgent', p_docs: [r.body.document.id] })
    expect(rep.error).toBeNull()
  })

  it('anchors every event into a Merkle root with an OpenTimestamps proof, and later events into a new batch', async () => {
    const { anchorNewEvents } = await import('../../netlify/lib/anchor')
    const r = await anchorNewEvents(admin)
    expect(r.anchored).toBeGreaterThan(5)
    const { data: events } = await user.from('evidence_events').select('id, hash').eq('property_id', propertyId)
    const { data: proofs } = await user.from('anchor_proofs').select('*').in('event_id', events!.map((e) => e.id))
    expect(proofs!.length).toBe(events!.length)
    const { data: batch } = await anon.from('anchor_batches').select('*').eq('id', proofs![0].batch_id).single()
    for (const e of events!) {
      const p = proofs!.find((x) => x.event_id === e.id)!
      expect(await rootFromProof(e.hash, p.path)).toBe(batch!.merkle_root)
    }
    const ots = await parseOtsFile(hexToBytes(batch!.ots_proof.replace(/^\\x/, '')))
    expect(Buffer.from(ots.digest).toString('hex')).toBe(batch!.merkle_root)
    expect(summarise(ots.stamp).pending).toEqual([calendarUrl])
    expect((await anchorNewEvents(admin)).anchored).toBe(0)
  })
})
