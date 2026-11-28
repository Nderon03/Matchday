// Minimal OpenTimestamps (https://opentimestamps.org) implementation: build, parse, serialise and
// upgrade .ots proofs for a 32-byte digest (our Merkle root). Compatible with the reference `ots`
// client, so anyone can independently run:  ots verify -d <root-hex> proof.ots
//
// We deliberately do NOT claim to verify the Bitcoin attestation ourselves; the app reports what the
// calendar returned and tells people how to verify it independently.

import { bytesToHex, concatBytes, hexToBytes, sha256Bytes } from './hash'

export const HEADER_MAGIC = hexToBytes('004f70656e54696d657374616d7073000050726f6f6600bf89e2e884e89294')
const PENDING_TAG = '83dfe30d2ef90c8e'
const BITCOIN_TAG = '0588960d73d71901'

export type Attestation =
  | { type: 'pending'; uri: string }
  | { type: 'bitcoin'; height: number }
  | { type: 'unknown'; tag: string; payload: Uint8Array }

export type Op = { tag: number; arg?: Uint8Array }
export type Stamp = { msg: Uint8Array; attestations: Attestation[]; ops: { op: Op; stamp: Stamp }[] }

const OP_SHA256 = 0x08
const OP_APPEND = 0xf0
const OP_PREPEND = 0xf1
const OP_REVERSE = 0xf2
const BINARY_OPS = new Set([OP_APPEND, OP_PREPEND])

async function applyOp(op: Op, msg: Uint8Array): Promise<Uint8Array> {
  switch (op.tag) {
    case OP_SHA256:
      return sha256Bytes(msg)
    case OP_APPEND:
      return concatBytes(msg, op.arg!)
    case OP_PREPEND:
      return concatBytes(op.arg!, msg)
    case OP_REVERSE:
      return msg.slice().reverse()
    default:
      throw new Error(`unsupported OpenTimestamps operation 0x${op.tag.toString(16)}`)
  }
}

// ----------------------------------------------------------------------------- byte IO
class Writer {
  private parts: number[] = []
  byte(b: number) {
    this.parts.push(b & 0xff)
  }
  bytes(b: Uint8Array) {
    for (const x of b) this.parts.push(x)
  }
  varuint(n: number) {
    if (n === 0) return this.byte(0)
    while (n > 0) {
      let b = n & 0x7f
      n = Math.floor(n / 128)
      if (n > 0) b |= 0x80
      this.byte(b)
    }
  }
  varbytes(b: Uint8Array) {
    this.varuint(b.length)
    this.bytes(b)
  }
  out() {
    return new Uint8Array(this.parts)
  }
}

class Reader {
  pos = 0
  private buf: Uint8Array
  constructor(buf: Uint8Array) {
    this.buf = buf
  }
  byte(): number {
    if (this.pos >= this.buf.length) throw new Error('truncated proof')
    return this.buf[this.pos++]
  }
  bytes(n: number): Uint8Array {
    if (this.pos + n > this.buf.length) throw new Error('truncated proof')
    const b = this.buf.slice(this.pos, this.pos + n)
    this.pos += n
    return b
  }
  varuint(): number {
    let n = 0
    let mul = 1
    for (;;) {
      const b = this.byte()
      n += (b & 0x7f) * mul
      if (!(b & 0x80)) return n
      mul *= 128
      if (mul > 2 ** 49) throw new Error('varuint too large')
    }
  }
  varbytes(max = 8192): Uint8Array {
    const n = this.varuint()
    if (n > max) throw new Error('field too large')
    return this.bytes(n)
  }
  done() {
    return this.pos >= this.buf.length
  }
}

// ----------------------------------------------------------------------------- (de)serialise
function writeAttestation(w: Writer, a: Attestation) {
  const p = new Writer()
  let tag: string
  if (a.type === 'pending') {
    tag = PENDING_TAG
    p.varbytes(new TextEncoder().encode(a.uri))
  } else if (a.type === 'bitcoin') {
    tag = BITCOIN_TAG
    p.varuint(a.height)
  } else {
    tag = a.tag
    p.bytes(a.payload)
  }
  w.bytes(hexToBytes(tag))
  w.varbytes(p.out())
}

function readAttestation(r: Reader): Attestation {
  const tag = bytesToHex(r.bytes(8))
  const payload = r.varbytes()
  const pr = new Reader(payload)
  if (tag === PENDING_TAG) {
    const uri = new TextDecoder().decode(pr.varbytes(1000))
    // calendars must be https; plain http is accepted only for a calendar on this machine (testing)
    if (!/^(https:\/\/[a-zA-Z0-9.\-_/:]+|http:\/\/(127\.0\.0\.1|localhost)(:\d+)?)$/.test(uri)) throw new Error('invalid calendar URI')
    return { type: 'pending', uri }
  }
  if (tag === BITCOIN_TAG) return { type: 'bitcoin', height: pr.varuint() }
  return { type: 'unknown', tag, payload }
}

function writeStamp(w: Writer, s: Stamp) {
  const items: (() => void)[] = []
  for (const a of s.attestations)
    items.push(() => {
      w.byte(0x00)
      writeAttestation(w, a)
    })
  for (const { op, stamp } of s.ops)
    items.push(() => {
      w.byte(op.tag)
      if (BINARY_OPS.has(op.tag)) w.varbytes(op.arg!)
      writeStamp(w, stamp)
    })
  if (items.length === 0) throw new Error('empty timestamp')
  items.forEach((fn, i) => {
    if (i < items.length - 1) w.byte(0xff)
    fn()
  })
}

async function readItem(r: Reader, s: Stamp, tag: number, depth: number) {
  if (tag === 0x00) {
    s.attestations.push(readAttestation(r))
    return
  }
  const op: Op = { tag }
  if (BINARY_OPS.has(tag)) op.arg = r.varbytes(4096)
  const msg = await applyOp(op, s.msg)
  const child: Stamp = { msg, attestations: [], ops: [] }
  await readStampInto(r, child, depth + 1)
  s.ops.push({ op, stamp: child })
}

async function readStampInto(r: Reader, s: Stamp, depth = 0) {
  if (depth > 256) throw new Error('proof too deep')
  let tag = r.byte()
  while (tag === 0xff) {
    await readItem(r, s, r.byte(), depth)
    tag = r.byte()
  }
  await readItem(r, s, tag, depth)
}

export async function parseStamp(bytes: Uint8Array, msg: Uint8Array): Promise<Stamp> {
  const r = new Reader(bytes)
  const s: Stamp = { msg, attestations: [], ops: [] }
  await readStampInto(r, s)
  if (!r.done()) throw new Error('trailing bytes in timestamp')
  return s
}

export function serializeStamp(stamp: Stamp): Uint8Array {
  const w = new Writer()
  writeStamp(w, stamp)
  return w.out()
}

/** Detached .ots file for a SHA-256 digest. */
export function serializeOtsFile(digest: Uint8Array, stamp: Stamp): Uint8Array {
  const w = new Writer()
  w.bytes(HEADER_MAGIC)
  w.varuint(1)
  w.byte(OP_SHA256)
  w.bytes(digest)
  writeStamp(w, stamp)
  return w.out()
}

export async function parseOtsFile(file: Uint8Array): Promise<{ digest: Uint8Array; stamp: Stamp }> {
  const r = new Reader(file)
  const magic = r.bytes(HEADER_MAGIC.length)
  if (bytesToHex(magic) !== bytesToHex(HEADER_MAGIC)) throw new Error('not an OpenTimestamps proof')
  if (r.varuint() !== 1) throw new Error('unsupported proof version')
  if (r.byte() !== OP_SHA256) throw new Error('only SHA-256 proofs are supported')
  const digest = r.bytes(32)
  const s: Stamp = { msg: digest, attestations: [], ops: [] }
  await readStampInto(r, s)
  if (!r.done()) throw new Error('trailing bytes in proof')
  return { digest, stamp: s }
}

export function walkAttestations(s: Stamp, fn: (a: Attestation, node: Stamp) => void) {
  for (const a of s.attestations) fn(a, s)
  for (const o of s.ops) walkAttestations(o.stamp, fn)
}

export function summarise(s: Stamp): { pending: string[]; bitcoinHeights: number[] } {
  const pending: string[] = []
  const bitcoinHeights: number[] = []
  walkAttestations(s, (a) => {
    if (a.type === 'pending') pending.push(a.uri)
    if (a.type === 'bitcoin') bitcoinHeights.push(a.height)
  })
  return { pending, bitcoinHeights }
}

/** Merge several calendar responses for the same digest into one stamp (a fork). */
export function mergeStamps(digest: Uint8Array, stamps: Stamp[]): Stamp {
  return {
    msg: digest,
    attestations: stamps.flatMap((s) => s.attestations),
    ops: stamps.flatMap((s) => s.ops),
  }
}

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>

/** Submit a digest to public calendars. Returns the merged (pending) stamp and calendars that accepted it. */
export async function submitToCalendars(digest: Uint8Array, calendars: string[], fetcher: Fetcher = fetch) {
  const accepted: string[] = []
  const stamps: Stamp[] = []
  const errors: string[] = []
  await Promise.all(
    calendars.map(async (cal) => {
      try {
        const res = await fetcher(`${cal.replace(/\/$/, '')}/digest`, {
          method: 'POST',
          headers: { Accept: 'application/vnd.opentimestamps.v1', 'User-Agent': 'letproof-anchor/1' },
          body: digest as BodyInit,
        })
        if (!res.ok) throw new Error(`HTTP ${res.status}`)
        stamps.push(await parseStamp(new Uint8Array(await res.arrayBuffer()), digest))
        accepted.push(cal)
      } catch (e) {
        errors.push(`${cal}: ${(e as Error).message}`)
      }
    }),
  )
  return { stamp: stamps.length ? mergeStamps(digest, stamps) : null, accepted, errors }
}

/** Ask each pending calendar for a completed attestation and graft it into the stamp. */
export async function upgradeStamp(stamp: Stamp, fetcher: Fetcher = fetch): Promise<{ changed: boolean; errors: string[] }> {
  const jobs: { node: Stamp; uri: string }[] = []
  walkAttestations(stamp, (a, node) => {
    if (a.type === 'pending') jobs.push({ node, uri: a.uri })
  })
  let changed = false
  const errors: string[] = []
  for (const { node, uri } of jobs) {
    try {
      const res = await fetcher(`${uri.replace(/\/$/, '')}/timestamp/${bytesToHex(node.msg)}`, {
        headers: { Accept: 'application/vnd.opentimestamps.v1', 'User-Agent': 'letproof-anchor/1' },
      })
      if (res.status === 404) continue // not yet confirmed
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const upgraded = await parseStamp(new Uint8Array(await res.arrayBuffer()), node.msg)
      // keep existing items, add new ones (reference client behaviour)
      node.ops.push(...upgraded.ops)
      node.attestations.push(...upgraded.attestations.filter((a) => a.type !== 'pending'))
      changed = true
    } catch (e) {
      errors.push(`${uri}: ${(e as Error).message}`)
    }
  }
  return { changed, errors }
}

export const DEFAULT_CALENDARS = [
  'https://a.pool.opentimestamps.org',
  'https://b.pool.opentimestamps.org',
  'https://a.pool.eternitywall.com',
]
