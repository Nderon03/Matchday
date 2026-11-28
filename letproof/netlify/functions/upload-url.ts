// Step 1 of an upload: the server records an intent and issues a one-time signed upload URL.
// Members authenticate with their session; tenants with their tenancy portal token.
import type { Config } from '@netlify/functions'
import { ALLOWED_MIME, BUCKET, HttpError, MAX_BYTES, adminClient, body, handler, isUuid, json, requireRank, userFromRequest } from '../lib/server'

type Body = {
  property_id?: string
  tenancy_id?: string | null
  portal_token?: string
  tenant_name?: string
  filename: string
  mime: string
  size: number
  sha256: string
  category?: string
}

export default handler(async (req) => {
  const b = await body<Body>(req)
  if (typeof b.filename !== 'string' || !b.filename.trim()) throw new HttpError(400, 'File name missing')
  if (!ALLOWED_MIME.has(b.mime)) throw new HttpError(415, 'That file type is not supported. Use photos, videos, PDFs, Word or text files.')
  if (!Number.isInteger(b.size) || b.size <= 0 || b.size > MAX_BYTES) throw new HttpError(413, 'Files must be 50 MB or smaller')
  if (typeof b.sha256 !== 'string' || !/^[0-9a-f]{64}$/.test(b.sha256)) throw new HttpError(400, 'Invalid file fingerprint')
  const admin = adminClient()
  const filename = b.filename.replace(/[\\/\u0000-\u001f]/g, '_').slice(0, 200)

  let workspaceId: string, propertyId: string, tenancyId: string | null, actorType: 'member' | 'tenant', actorUser: string | null = null

  if (b.portal_token) {
    if (!isUuid(b.portal_token)) throw new HttpError(404, 'Portal link not found')
    const { data: t } = await admin.from('tenancies').select('id, property_id, workspace_id, portal_enabled').eq('portal_token', b.portal_token).single()
    if (!t || !t.portal_enabled) throw new HttpError(404, 'Portal link not found')
    const since = new Date(Date.now() - 86400000).toISOString()
    const { count } = await admin.from('upload_intents').select('id', { count: 'exact', head: true }).eq('tenancy_id', t.id).eq('actor_type', 'tenant').gte('created_at', since)
    if ((count ?? 0) >= 40) throw new HttpError(429, 'Upload limit reached for today. Please try again tomorrow.')
    ;({ workspace_id: workspaceId, property_id: propertyId, id: tenancyId } = t)
    actorType = 'tenant'
  } else {
    const { client, userId } = await userFromRequest(req)
    if (!isUuid(b.property_id)) throw new HttpError(400, 'Property missing')
    const { data: p } = await client.from('properties').select('id, workspace_id').eq('id', b.property_id).single()
    if (!p) throw new HttpError(404, 'Property not found')
    await requireRank(client, p.workspace_id, 2)
    if (b.tenancy_id) {
      const { data: t } = await client.from('tenancies').select('id').eq('id', b.tenancy_id).eq('property_id', p.id).single()
      if (!t) throw new HttpError(404, 'Tenancy not found')
    }
    workspaceId = p.workspace_id
    propertyId = p.id
    tenancyId = b.tenancy_id ?? null
    actorType = 'member'
    actorUser = userId
  }

  const path = `ws/${workspaceId}/${crypto.randomUUID()}`
  const { data: intent, error } = await admin.from('upload_intents').insert({
    workspace_id: workspaceId, property_id: propertyId, tenancy_id: tenancyId, storage_path: path, original_filename: filename,
    mime_type: b.mime, size_bytes: b.size, client_sha256: b.sha256, actor_type: actorType, actor_user: actorUser,
  }).select('id').single()
  if (error) throw new HttpError(500, error.message)

  const signed = await admin.storage.from(BUCKET).createSignedUploadUrl(path)
  if (signed.error) throw new HttpError(500, signed.error.message)
  return json({ intent_id: intent.id, path, token: signed.data.token })
})

export const config: Config = { path: '/api/upload-url' }
