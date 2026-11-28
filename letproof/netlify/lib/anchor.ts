// Anchoring pipeline: batch unanchored event hashes into a Merkle tree, timestamp the root with public
// OpenTimestamps calendars (which commit to Bitcoin), then later upgrade pending proofs.
import type { SupabaseClient } from '@supabase/supabase-js'
import { bytesToHex, hexToBytes } from '../../src/lib/integrity/hash'
import { buildMerkle } from '../../src/lib/integrity/merkle'
import { DEFAULT_CALENDARS, parseOtsFile, serializeOtsFile, submitToCalendars, summarise, upgradeStamp } from '../../src/lib/integrity/ots'
import { env } from './server'

const MAX_BATCH = 5000

function calendars(): string[] {
  const c = env('OTS_CALENDARS')
  return c ? c.split(',').map((s) => s.trim()).filter(Boolean) : DEFAULT_CALENDARS
}

const toBytea = (b: Uint8Array) => '\\x' + bytesToHex(b)
const fromBytea = (s: string) => hexToBytes(s.replace(/^\\x/, ''))

export async function anchorNewEvents(admin: SupabaseClient) {
  // events without a proof, oldest first
  const { data: events, error } = await admin.rpc('unanchored_events', { p_limit: MAX_BATCH })
  if (error) throw new Error(error.message)
  const rows = (events ?? []) as { id: string; hash: string }[]
  if (rows.length === 0) return { anchored: 0 }
  const { root, proofs } = await buildMerkle(rows.map((r) => r.hash))
  const digest = hexToBytes(root)
  const sub = await submitToCalendars(digest, calendars())
  if (!sub.stamp) return { anchored: 0, error: `No calendar accepted the root: ${sub.errors.join('; ')}` }
  const ots = serializeOtsFile(digest, sub.stamp)
  const { data: batch, error: bErr } = await admin.from('anchor_batches').insert({
    merkle_root: root, leaf_count: rows.length, ots_proof: toBytea(ots), calendars: sub.accepted, status: 'pending',
    error: sub.errors.length ? sub.errors.join('; ') : null,
  }).select('id').single()
  if (bErr) throw new Error(bErr.message)
  const proofRows = rows.map((r, i) => ({ event_id: r.id, batch_id: batch.id, leaf_index: i, path: proofs[i] }))
  for (let i = 0; i < proofRows.length; i += 500) {
    const { error: pErr } = await admin.from('anchor_proofs').insert(proofRows.slice(i, i + 500))
    if (pErr) throw new Error(pErr.message)
  }
  return { anchored: rows.length, root, calendars: sub.accepted, warnings: sub.errors }
}

export async function upgradePendingBatches(admin: SupabaseClient) {
  const cutoff = new Date(Date.now() - 60 * 60 * 1000).toISOString()
  const { data: batches } = await admin.from('anchor_batches').select('id, merkle_root, ots_proof, created_at')
    .in('status', ['pending', 'submitted']).lt('created_at', cutoff)
    .or(`last_checked_at.is.null,last_checked_at.lt.${cutoff}`).limit(50)
  let confirmed = 0
  for (const b of batches ?? []) {
    try {
      const { digest, stamp } = await parseOtsFile(fromBytea(b.ots_proof))
      const { changed, errors } = await upgradeStamp(stamp)
      const { bitcoinHeights } = summarise(stamp)
      const update: Record<string, unknown> = { last_checked_at: new Date().toISOString(), error: errors.length ? errors.join('; ') : null }
      if (changed) update.ots_proof = toBytea(serializeOtsFile(digest, stamp))
      if (bitcoinHeights.length) {
        update.status = 'confirmed'
        update.bitcoin_block_height = Math.min(...bitcoinHeights)
        confirmed++
      }
      await admin.from('anchor_batches').update(update).eq('id', b.id)
    } catch (e) {
      await admin.from('anchor_batches').update({ last_checked_at: new Date().toISOString(), error: (e as Error).message }).eq('id', b.id)
    }
  }
  return { checked: batches?.length ?? 0, confirmed }
}
