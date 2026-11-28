import { describe, expect, it } from 'vitest'
import { bytesToHex, hexToBytes, sha256Hex } from '../../src/lib/integrity/hash'
import { buildMerkle, rootFromProof } from '../../src/lib/integrity/merkle'
import {
  HEADER_MAGIC, mergeStamps, parseOtsFile, parseStamp, serializeOtsFile, serializeStamp, summarise, upgradeStamp, type Stamp,
} from '../../src/lib/integrity/ots'
import { verifyManifest, type Manifest } from '../../src/lib/integrity/manifest'

const h = (s: string) => sha256Hex(s)

describe('sha256', () => {
  it('matches the known vector for "abc"', async () => {
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })
})

describe('merkle', () => {
  it('produces valid inclusion proofs for every leaf, for many tree sizes', async () => {
    for (const n of [1, 2, 3, 4, 5, 7, 8, 9, 16, 33]) {
      const leaves = await Promise.all(Array.from({ length: n }, (_, i) => h(`event-${i}`)))
      const { root, proofs } = await buildMerkle(leaves)
      for (let i = 0; i < n; i++) expect(await rootFromProof(leaves[i], proofs[i])).toBe(root)
    }
  })
  it('rejects a tampered leaf or proof', async () => {
    const leaves = await Promise.all(['a', 'b', 'c'].map(h))
    const { root, proofs } = await buildMerkle(leaves)
    expect(await rootFromProof(await h('x'), proofs[0])).not.toBe(root)
    const bad = proofs[1].map((s) => ({ ...s, side: (s.side === 'L' ? 'R' : 'L') as 'L' | 'R' }))
    expect(await rootFromProof(leaves[1], bad)).not.toBe(root)
  })
  it('single leaf root is domain separated, not the leaf itself', async () => {
    const leaf = await h('only')
    const { root } = await buildMerkle([leaf])
    expect(root).not.toBe(leaf)
  })
})

async function fakeCalendarStamp(digest: Uint8Array, uri: string): Promise<Stamp> {
  // shape of a real calendar response: append nonce, sha256, prepend, append, sha256, pending attestation
  const bytes = new Uint8Array([
    0xf0, 16, ...new Uint8Array(16).fill(7),
    0x08,
    0xf1, 4, 1, 2, 3, 4,
    0xf0, 8, ...new Uint8Array(8).fill(9),
    0x08,
    0x00, ...hexToBytes('83dfe30d2ef90c8e'), uri.length + 1, uri.length, ...new TextEncoder().encode(uri),
  ])
  return parseStamp(bytes, digest)
}

describe('OpenTimestamps format', () => {
  it('round-trips a calendar response and a merged .ots file', async () => {
    const digest = hexToBytes(await h('root'))
    const a = await fakeCalendarStamp(digest, 'https://a.pool.opentimestamps.org')
    const b = await fakeCalendarStamp(digest, 'https://b.pool.opentimestamps.org')
    const merged = mergeStamps(digest, [a, b])
    const file = serializeOtsFile(digest, merged)
    expect(bytesToHex(file.slice(0, HEADER_MAGIC.length))).toBe(bytesToHex(HEADER_MAGIC))
    const parsed = await parseOtsFile(file)
    expect(bytesToHex(parsed.digest)).toBe(bytesToHex(digest))
    expect(summarise(parsed.stamp).pending.sort()).toEqual(['https://a.pool.opentimestamps.org', 'https://b.pool.opentimestamps.org'])
    expect(bytesToHex(serializeStamp(parsed.stamp))).toBe(bytesToHex(serializeStamp(merged)))
  })

  it('upgrades a pending attestation to a Bitcoin attestation', async () => {
    const digest = hexToBytes(await h('root2'))
    const stamp = await fakeCalendarStamp(digest, 'https://a.pool.opentimestamps.org')
    let requested = ''
    const fetcher = async (url: string) => {
      requested = url
      // calendar returns: sha256 then bitcoin attestation at height 800000
      const w = [0x08, 0x00, ...hexToBytes('0588960d73d71901'), 3, 0x80, 0xea, 0x30]
      return new Response(new Uint8Array(w))
    }
    const { changed } = await upgradeStamp(stamp, fetcher as never)
    expect(changed).toBe(true)
    expect(requested).toMatch(/^https:\/\/a\.pool\.opentimestamps\.org\/timestamp\/[0-9a-f]{64}$/)
    expect(summarise(stamp).bitcoinHeights).toEqual([800000])
  })

  it('refuses malformed proofs', async () => {
    await expect(parseOtsFile(new Uint8Array([1, 2, 3]))).rejects.toThrow()
    const digest = hexToBytes(await h('x'))
    await expect(parseStamp(new Uint8Array([0xf0, 200]), digest)).rejects.toThrow()
  })
})

describe('manifest verification', () => {
  async function makeManifest(): Promise<Manifest> {
    const ledger = '11111111-1111-1111-1111-111111111111'
    const events: Manifest['events'] = []
    let prev: string | null = null
    for (let seq = 1; seq <= 3; seq++) {
      const canonical = JSON.stringify({ v: 1, ledger, seq, id: `e${seq}`, files: [], prev })
      const hash = await h(canonical)
      events.push({ seq, id: `e${seq}`, hash, canonical, anchor: null })
      prev = hash
    }
    const { root, proofs } = await buildMerkle(events.map((e) => e.hash))
    events.forEach((e, i) => (e.anchor = { root, proof: proofs[i] }))
    return {
      format: 'letproof-bundle/1', generated_at: new Date().toISOString(),
      bundle: { code: 'ABC', purpose: 'full_record', verify_url: '' },
      ledger: { id: ledger, head_seq: 3, head_hash: prev!, jurisdiction: 'england' },
      scope: { tenancy_id: null, event_count: 3, excluded_seqs: [] },
      events, files: [],
      anchors: [{ root, status: 'pending', bitcoin_block_height: null, anchored_at: '', ots_base64: null }],
    }
  }
  it('accepts an intact manifest', async () => {
    const r = await verifyManifest(await makeManifest())
    expect(r.ok).toBe(true)
    expect(r.summary).toMatchObject({ total: 3, hashOk: 3, linksOk: 3, anchored: 3 })
  })
  it('detects an edited event', async () => {
    const m = await makeManifest()
    m.events[1].canonical = m.events[1].canonical.replace('"e2"', '"e2x"')
    const r = await verifyManifest(m)
    expect(r.ok).toBe(false)
    expect(r.events[1].hashOk).toBe(false)
  })
  it('detects a re-hashed edit through the broken link', async () => {
    const m = await makeManifest()
    m.events[1].canonical = JSON.stringify({ v: 1, ledger: m.ledger.id, seq: 2, id: 'e2', files: [], prev: m.events[0].hash, edited: true })
    m.events[1].hash = await h(m.events[1].canonical)
    const r = await verifyManifest(m)
    expect(r.ok).toBe(false)
    expect(r.events[2].linkOk).toBe(false)
    expect(r.events[1].anchor).toBe('mismatch')
  })
})
