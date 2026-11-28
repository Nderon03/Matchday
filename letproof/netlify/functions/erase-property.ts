// Owner-only permanent erasure of one property: stored files first, then the ledger (audited in SQL).
import type { Config } from '@netlify/functions'
import { BUCKET, HttpError, adminClient, body, handler, isUuid, json, requireRank, userFromRequest } from '../lib/server'

export default handler(async (req) => {
  const b = await body<{ property_id: string; confirm: string }>(req)
  if (!isUuid(b.property_id)) throw new HttpError(400, 'Property not found')
  const { client } = await userFromRequest(req)
  const { data: p } = await client.from('properties').select('id, workspace_id, postcode').eq('id', b.property_id).single()
  if (!p) throw new HttpError(404, 'Property not found')
  await requireRank(client, p.workspace_id, 3)
  if ((b.confirm ?? '').trim().toUpperCase() !== p.postcode) throw new HttpError(400, 'The postcode does not match')
  const admin = adminClient()
  const { data: docs } = await admin.from('documents').select('storage_path').eq('property_id', p.id)
  const { data: intents } = await admin.from('upload_intents').select('storage_path').eq('property_id', p.id).is('finalised_at', null)
  const paths = [...(docs ?? []), ...(intents ?? [])].map((d) => d.storage_path)
  for (let i = 0; i < paths.length; i += 100) {
    const r = await admin.storage.from(BUCKET).remove(paths.slice(i, i + 100))
    if (r.error) throw new HttpError(500, 'Could not delete stored files; nothing was erased. Please try again.')
  }
  const r = await client.rpc('purge_property', { p_property: p.id, p_confirm: p.postcode })
  if (r.error) throw new HttpError(500, r.error.message)
  return json(r.data)
})

export const config: Config = { path: '/api/erase-property' }
