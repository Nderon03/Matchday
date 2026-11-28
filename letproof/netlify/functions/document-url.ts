// Short-lived download link for a member, with the access recorded in the access log.
import type { Config } from '@netlify/functions'
import { BUCKET, HttpError, adminClient, body, handler, isUuid, json, userFromRequest } from '../lib/server'

export default handler(async (req) => {
  const b = await body<{ document_id: string; download?: boolean }>(req)
  if (!isUuid(b.document_id)) throw new HttpError(400, 'Document not found')
  const { client } = await userFromRequest(req)
  const { data: doc } = await client.from('documents').select('id, property_id, tenancy_id, storage_path, original_filename').eq('id', b.document_id).single()
  if (!doc) throw new HttpError(404, 'Document not found')
  const log = await client.rpc('log_access', {
    p_property: doc.property_id, p_tenancy: doc.tenancy_id, p_action: b.download ? 'download_document' : 'view_document',
    p_target_type: 'document', p_target: doc.id,
  })
  if (log.error) throw new HttpError(403, 'Not permitted')
  const s = await adminClient().storage.from(BUCKET).createSignedUrl(doc.storage_path, 120, b.download ? { download: doc.original_filename } : undefined)
  if (s.error) throw new HttpError(500, s.error.message)
  return json({ url: s.data.signedUrl, expires_in: 120 })
})

export const config: Config = { path: '/api/document-url' }
