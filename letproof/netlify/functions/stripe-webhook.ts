// Stripe is the source of truth for paid plans. Signature-verified and idempotent.
import type { Config } from '@netlify/functions'
import type Stripe from 'stripe'
import { PLAN_QUOTA, planForPrice, stripe } from '../lib/billing'
import { adminClient, requireEnv } from '../lib/server'

async function applySubscription(sub: Stripe.Subscription) {
  const admin = adminClient()
  const wsId = sub.metadata?.workspace_id
  const customer = typeof sub.customer === 'string' ? sub.customer : sub.customer.id
  const q = admin.from('workspaces').select('id, comped')
  const { data: ws } = wsId ? await q.eq('id', wsId).single() : await q.eq('stripe_customer_id', customer).single()
  if (!ws) throw new Error(`workspace not found for subscription ${sub.id}`)
  const item = sub.items.data[0]
  const plan = planForPrice(item?.price?.id)
  const live = ['active', 'trialing', 'past_due'].includes(sub.status)
  const periodEnd = (item as unknown as { current_period_end?: number })?.current_period_end
    ?? (sub as unknown as { current_period_end?: number }).current_period_end
  const update: Record<string, unknown> = {
    stripe_customer_id: customer,
    stripe_subscription_id: sub.id,
    subscription_status: sub.status,
    current_period_end: periodEnd ? new Date(periodEnd * 1000).toISOString() : null,
  }
  if (!ws.comped) {
    if (live && plan) {
      update.plan = plan
      update.property_quota = PLAN_QUOTA[plan]
    } else if (!live) {
      update.plan = 'free'
      update.property_quota = 1 // existing properties and their evidence stay readable; new ones need a plan
    }
  }
  const { error } = await admin.from('workspaces').update(update).eq('id', ws.id)
  if (error) throw new Error(error.message)
}

export default async (req: Request) => {
  const s = stripe()
  const sig = req.headers.get('stripe-signature')
  const raw = await req.text()
  let event: Stripe.Event
  try {
    event = await s.webhooks.constructEventAsync(raw, sig ?? '', requireEnv('STRIPE_WEBHOOK_SECRET'))
  } catch {
    return new Response('Invalid signature', { status: 400 })
  }
  const admin = adminClient()
  const { error: dup } = await admin.from('stripe_events').insert({ id: event.id, type: event.type })
  if (dup) {
    if (dup.code === '23505') return new Response('Already processed', { status: 200 })
    return new Response('Storage error', { status: 500 })
  }
  try {
    switch (event.type) {
      case 'checkout.session.completed': {
        const cs = event.data.object as Stripe.Checkout.Session
        const wsId = cs.metadata?.workspace_id
        if (cs.mode === 'payment' && cs.metadata?.kind === 'bundle_pass' && cs.payment_status === 'paid' && wsId) {
          const r = await admin.rpc('grant_bundle_credit', { p_workspace: wsId, p_credits: 1 })
          if (r.error) throw new Error(r.error.message)
        }
        if (cs.mode === 'subscription' && cs.subscription) {
          const sub = await s.subscriptions.retrieve(typeof cs.subscription === 'string' ? cs.subscription : cs.subscription.id)
          if (!sub.metadata?.workspace_id && wsId) sub.metadata = { ...sub.metadata, workspace_id: wsId }
          await applySubscription(sub)
        }
        break
      }
      case 'customer.subscription.created':
      case 'customer.subscription.updated':
      case 'customer.subscription.deleted':
        await applySubscription(event.data.object as Stripe.Subscription)
        break
    }
  } catch (e) {
    // let Stripe retry: forget the event id so the retry is processed
    await admin.from('stripe_events').delete().eq('id', event.id)
    console.error(e)
    return new Response('Handler error', { status: 500 })
  }
  return new Response('ok', { status: 200 })
}

export const config: Config = { path: '/api/stripe-webhook' }
