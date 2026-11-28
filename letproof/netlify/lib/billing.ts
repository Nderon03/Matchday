import Stripe from 'stripe'
import { env, requireEnv } from './server'

export function stripe(): Stripe {
  return new Stripe(requireEnv('STRIPE_SECRET_KEY'))
}

export type PaidPlan = 'landlord' | 'portfolio'
export const PLAN_QUOTA: Record<PaidPlan, number> = { landlord: 3, portfolio: 15 }

export function priceFor(plan: PaidPlan, interval: 'month' | 'year'): string | undefined {
  return env(`STRIPE_PRICE_${plan.toUpperCase()}_${interval === 'month' ? 'MONTHLY' : 'YEARLY'}`)
}

/** Map a Stripe price id back to our plan. Unknown prices are ignored (never grant access by accident). */
export function planForPrice(priceId: string | undefined | null): PaidPlan | null {
  if (!priceId) return null
  for (const plan of ['landlord', 'portfolio'] as PaidPlan[])
    for (const i of ['month', 'year'] as const) if (priceFor(plan, i) === priceId) return plan
  return null
}
