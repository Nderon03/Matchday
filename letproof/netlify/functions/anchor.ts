// Scheduled hourly: anchor new evidence and upgrade pending proofs.
import type { Config } from '@netlify/functions'
import { anchorNewEvents, upgradePendingBatches } from '../lib/anchor'
import { adminClient } from '../lib/server'

export default async () => {
  const admin = adminClient()
  const upgraded = await upgradePendingBatches(admin)
  const anchored = await anchorNewEvents(admin)
  console.log(JSON.stringify({ upgraded, anchored }))
  return new Response(null, { status: 204 })
}

export const config: Config = { schedule: '@hourly' }
