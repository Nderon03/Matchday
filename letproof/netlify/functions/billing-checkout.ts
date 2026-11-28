// Start a Stripe Checkout session for a subscription plan or a one-off bundle pass.
import type { Config } from '@netlify/functions'
import { priceFor, stripe, type PaidPlan } from '../lib/billing'
import { HttpError, adminClient, appUrl, body, env, handler, json, requireRank, userFromRequest } from '../lib/server'

type Body = { kind: 'plan' | 'bundle_pass'; plan?: PaidPlan; interval?: 'month' | 'year' }

export default handler(async (req) => {
  const b = await body<Body>(req)
  const { client, userId, email } = await userFromRequest(req)
  const { data: mw } = await client.rpc('my_workspace')
  const ws = mw?.workspace
  if (!ws) throw new HttpError(404, 'Workspace not found')
  await requireRank(client, ws.id, 3)

  let price: string | undefined
  if (b.kind === 'bundle_pass') price = env('STRIPE_PRICE_BUNDLE_PASS')
  else if (b.kind === 'plan' && (b.plan === 'landlord' || b.plan === 'portfolio')) price = priceFor(b.plan, b.interval === 'year' ? 'year' : 'month')
  if (!price) throw new HttpError(400, 'That option is not available')

  const s = stripe()
  const admin = adminClient()
  let customer = ws.stripe_customer_id as string | null
  if (!customer) {
    const c = await s.customers.create({ email, metadata: { workspace_id: ws.id, user_id: userId } })
    customer = c.id
    await admin.from('workspaces').update({ stripe_customer_id: customer }).eq('id', ws.id)
  }
  if (b.kind === 'plan' && ws.stripe_subscription_id && ['active', 'trialing', 'past_due'].includes(ws.subscription_status)) {
    throw new HttpError(409, 'You already have a subscription. Use "Manage billing" to change plan.')
  }

  const session = await s.checkout.sessions.create({
    mode: b.kind === 'bundle_pass' ? 'payment' : 'subscription',
    customer,
    line_items: [{ price, quantity: 1 }],
    client_reference_id: ws.id,
    metadata: { workspace_id: ws.id, kind: b.kind },
    ...(b.kind === 'plan' ? { subscription_data: { metadata: { workspace_id: ws.id } } } : { payment_intent_data: { metadata: { workspace_id: ws.id, kind: 'bundle_pass' } } }),
    allow_promotion_codes: true,
    automatic_tax: env('STRIPE_AUTOMATIC_TAX') === 'true' ? { enabled: true } : undefined,
    customer_update: env('STRIPE_AUTOMATIC_TAX') === 'true' ? { address: 'auto' } : undefined,
    success_url: `${appUrl()}/app/settings?billing=success`,
    cancel_url: `${appUrl()}/app/settings?billing=cancelled`,
  })
  return json({ url: session.url })
})

export const config: Config = { path: '/api/billing-checkout' }
