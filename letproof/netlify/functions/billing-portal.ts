import type { Config } from '@netlify/functions'
import { stripe } from '../lib/billing'
import { HttpError, appUrl, handler, json, requireRank, userFromRequest } from '../lib/server'

export default handler(async (req) => {
  if (req.method !== 'POST') throw new HttpError(405, 'Use POST')
  const { client } = await userFromRequest(req)
  const { data: mw } = await client.rpc('my_workspace')
  const ws = mw?.workspace
  if (!ws?.stripe_customer_id) throw new HttpError(400, 'No billing account yet')
  await requireRank(client, ws.id, 3)
  const p = await stripe().billingPortal.sessions.create({ customer: ws.stripe_customer_id, return_url: `${appUrl()}/app/settings` })
  return json({ url: p.url })
})

export const config: Config = { path: '/api/billing-portal' }
