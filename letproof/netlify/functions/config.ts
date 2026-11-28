// Which optional services are switched on. The app hides features whose service is not configured.
import type { Config } from '@netlify/functions'
import { env, handler, json } from '../lib/server'

export default handler(async () =>
  json({
    billing: !!(env('STRIPE_SECRET_KEY') && env('STRIPE_WEBHOOK_SECRET')),
    ai: !!env('ANTHROPIC_API_KEY'),
    email: !!env('RESEND_API_KEY'),
    prices: {
      landlord_monthly: !!env('STRIPE_PRICE_LANDLORD_MONTHLY'),
      landlord_yearly: !!env('STRIPE_PRICE_LANDLORD_YEARLY'),
      portfolio_monthly: !!env('STRIPE_PRICE_PORTFOLIO_MONTHLY'),
      portfolio_yearly: !!env('STRIPE_PRICE_PORTFOLIO_YEARLY'),
      bundle_pass: !!env('STRIPE_PRICE_BUNDLE_PASS'),
    },
  }),
)

export const config: Config = { path: '/api/config' }
