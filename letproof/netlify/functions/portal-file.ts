// Tenant opens a document shared through the portal. The server records the first opening.
import type { Config } from '@netlify/functions'
import { BUCKET, HttpError, adminClient, body, handler, isUuid, json } from '../lib/server'

export default handler(async (req) => {
  const b = await body<{ portal_token: string; delivery_id: string }>(req)
  if (!isUuid(b.portal_token) || !isUuid(b.delivery_id)) throw new HttpError(404, 'Not found')
  const admin = adminClient()
  const r = await admin.rpc('portal_mark_opened', { p_token: b.portal_token, p_delivery: b.delivery_id })
  if (r.error) throw new HttpError(404, 'Not found')
  const s = await admin.storage.from(BUCKET).createSignedUrl(r.data.storage_path, 120, { download: r.data.filename })
  if (s.error) throw new HttpError(500, s.error.message)
  return json({ url: s.data.signedUrl })
})

export const config: Config = { path: '/api/portal-file' }
