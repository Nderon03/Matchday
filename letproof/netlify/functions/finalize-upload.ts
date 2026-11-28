// Step 2 of an upload: the server downloads what was stored, hashes it itself and only then creates
// the document and seals a "document added" event. A mismatch means the file changed in transit.
import type { Config } from '@netlify/functions'
import { BUCKET, HttpError, adminClient, body, handler, isUuid, json, memberLabel, sha256HexOf, userFromRequest } from '../lib/server'

type Body = { intent_id: string; portal_token?: string; tenant_name?: string; category?: string; note?: string }

const CATEGORIES = new Set(['photo', 'video', 'certificate', 'tenancy_agreement', 'notice', 'correspondence', 'invoice', 'inventory', 'receipt', 'other'])

export default handler(async (req) => {
  const b = await body<Body>(req)
  if (!isUuid(b.intent_id)) throw new HttpError(400, 'Upload not found')
  const admin = adminClient()
  const { data: intent } = await admin.from('upload_intents').select('*').eq('id', b.intent_id).single()
  if (!intent) throw new HttpError(404, 'Upload not found')
  if (intent.finalised_at) throw new HttpError(409, 'Upload already completed')

  let actorLabel: string, actorUser: string | null = null, tenantLabel: string | null = null
  if (intent.actor_type === 'tenant') {
    if (!isUuid(b.portal_token)) throw new HttpError(403, 'Not permitted')
    const { data: t } = await admin.from('tenancies').select('id, portal_enabled').eq('portal_token', b.portal_token).single()
    if (!t || !t.portal_enabled || t.id !== intent.tenancy_id) throw new HttpError(403, 'Not permitted')
    const { data: tenants } = await admin.from('tenants').select('full_name').eq('tenancy_id', t.id)
    const name = (tenants ?? []).find((x) => x.full_name === b.tenant_name)?.full_name
    if (!name) throw new HttpError(400, 'Choose your name from the list')
    actorLabel = `${name} (tenant, via portal)`
    tenantLabel = name
  } else {
    const { userId, email } = await userFromRequest(req)
    if (userId !== intent.actor_user) throw new HttpError(403, 'Not permitted')
    actorUser = userId
    actorLabel = await memberLabel(admin, userId, email)
  }

  const dl = await admin.storage.from(BUCKET).download(intent.storage_path)
  if (dl.error || !dl.data) throw new HttpError(400, 'The file did not finish uploading. Please try again.')
  const buf = await dl.data.arrayBuffer()
  const serverHash = await sha256HexOf(buf)
  if (serverHash !== intent.client_sha256 || buf.byteLength !== Number(intent.size_bytes)) {
    await admin.storage.from(BUCKET).remove([intent.storage_path])
    throw new HttpError(422, 'The stored file does not match the file you selected (it changed during upload). Nothing was saved; please try again.')
  }

  const category = CATEGORIES.has(b.category ?? '') ? b.category!
    : intent.mime_type.startsWith('image/') ? 'photo' : intent.mime_type.startsWith('video/') ? 'video' : 'other'
  const { data: doc, error } = await admin.from('documents').insert({
    workspace_id: intent.workspace_id, property_id: intent.property_id, tenancy_id: intent.tenancy_id,
    storage_path: intent.storage_path, original_filename: intent.original_filename, mime_type: intent.mime_type,
    size_bytes: intent.size_bytes, client_sha256: intent.client_sha256, server_sha256: serverHash, category,
    uploaded_by_type: intent.actor_type, uploaded_by_user: actorUser, uploaded_by_tenant_label: tenantLabel,
  }).select('*').single()
  if (error) throw new HttpError(500, error.message)
  await admin.from('upload_intents').update({ finalised_at: new Date().toISOString() }).eq('id', intent.id)

  const ev = await admin.rpc('append_event', {
    p_property: intent.property_id, p_tenancy: intent.tenancy_id, p_kind: 'document_added', p_nature: 'original',
    p_title: `File added: ${intent.original_filename}`, p_body: (b.note ?? '').slice(0, 2000),
    p_data: { document_id: doc.id, category, server_sha256: serverHash },
    p_docs: [doc.id], p_occurred: null, p_actor_type: intent.actor_type, p_actor_user: actorUser, p_actor_label: actorLabel, p_annotates: null,
  })
  if (ev.error) throw new HttpError(500, ev.error.message)
  return json({ document: doc, event: { seq: ev.data.seq, hash: ev.data.hash, recorded_at: ev.data.recorded_at } })
})

export const config: Config = { path: '/api/finalize-upload' }
