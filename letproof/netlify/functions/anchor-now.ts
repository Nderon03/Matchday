// Admin-only manual trigger for the anchoring pipeline (also useful when testing a new deployment).
import type { Config } from '@netlify/functions'
import { anchorNewEvents, upgradePendingBatches } from '../lib/anchor'
import { HttpError, adminClient, handler, json, userFromRequest } from '../lib/server'

export default handler(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Use POST')
  const { client } = await userFromRequest(req)
  const { data: isAdmin } = await client.rpc('is_admin')
  if (!isAdmin) throw new HttpError(403, 'Admins only')
  const admin = adminClient()
  const upgraded = await upgradePendingBatches(admin)
  const anchored = await anchorNewEvents(admin)
  return json({ upgraded, anchored })
})

export const config: Config = { path: '/api/anchor-now' }
