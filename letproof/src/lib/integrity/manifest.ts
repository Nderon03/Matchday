// The bundle manifest is the machine-readable twin of a PDF evidence bundle. It contains everything
// needed to check integrity without trusting Letproof: the exact canonical text of each event,
// its hash, the hash links, Merkle inclusion proofs and the OpenTimestamps proofs for each root.
// Specification: docs/VERIFICATION.md

import { sha256Hex } from './hash'
import { rootFromProof, type ProofStep } from './merkle'

export const MANIFEST_FORMAT = 'letproof-bundle/1'

export type ManifestEvent = {
  seq: number
  id: string
  hash: string
  canonical: string
  anchor: { root: string; proof: ProofStep[] } | null
}

export type ManifestFile = {
  id: string
  sha256: string
  name: string
  size: number
  mime: string
  exhibit: string
  embedded: boolean
}

export type ManifestAnchor = {
  root: string
  status: string
  bitcoin_block_height: number | null
  anchored_at: string
  ots_base64: string | null
}

export type Manifest = {
  format: typeof MANIFEST_FORMAT
  generated_at: string
  bundle: { code: string; purpose: string; verify_url: string }
  ledger: { id: string; head_seq: number; head_hash: string; jurisdiction: string }
  scope: { tenancy_id: string | null; event_count: number; excluded_seqs: number[] }
  events: ManifestEvent[]
  files: ManifestFile[]
  anchors: ManifestAnchor[]
}

export type EventCheck = {
  seq: number
  hashOk: boolean
  fieldsOk: boolean
  linkOk: boolean | null // null = previous event not in bundle, link not checkable here
  anchor: 'ok' | 'mismatch' | 'not_anchored'
  filesOk: boolean
  problems: string[]
}

export type ManifestCheck = {
  ok: boolean
  events: EventCheck[]
  summary: { total: number; hashOk: number; linksChecked: number; linksOk: number; anchored: number; anchorMismatch: number }
  problems: string[]
}

type Canon = {
  v: number
  ledger: string
  seq: number
  id: string
  prev: string | null
  files: { id: string; sha256: string }[]
}

export async function verifyManifest(m: Manifest): Promise<ManifestCheck> {
  const problems: string[] = []
  if (m.format !== MANIFEST_FORMAT) problems.push(`Unknown manifest format "${m.format}"`)
  const roots = new Map(m.anchors.map((a) => [a.root, a]))
  const files = new Map(m.files.map((f) => [f.id, f]))
  const bySeq = new Map(m.events.map((e) => [e.seq, e]))
  const checks: EventCheck[] = []

  for (const e of [...m.events].sort((a, b) => a.seq - b.seq)) {
    const p: string[] = []
    const computed = await sha256Hex(e.canonical)
    const hashOk = computed === e.hash
    if (!hashOk) p.push('Recomputed SHA-256 does not match the recorded hash')
    let c: Canon | null = null
    try {
      c = JSON.parse(e.canonical) as Canon
    } catch {
      p.push('Canonical record is not valid JSON')
    }
    const fieldsOk = !!c && c.v === 1 && c.seq === e.seq && c.id === e.id && c.ledger === m.ledger.id
    if (c && !fieldsOk) p.push('Event number, id or ledger in the record does not match')
    let linkOk: boolean | null = null
    const prevEv = bySeq.get(e.seq - 1)
    if (c) {
      if (e.seq === 1) linkOk = c.prev === null
      else if (prevEv) linkOk = c.prev === prevEv.hash
      if (linkOk === false) p.push(`Link to event #${e.seq - 1} is broken`)
    }
    let anchor: EventCheck['anchor'] = 'not_anchored'
    if (e.anchor) {
      const r = await rootFromProof(e.hash, e.anchor.proof)
      anchor = r === e.anchor.root && roots.has(r) ? 'ok' : 'mismatch'
      if (anchor === 'mismatch') p.push('Merkle proof does not lead to a listed anchor root')
    }
    let filesOk = true
    for (const f of c?.files ?? []) {
      const mf = files.get(f.id)
      if (!mf || mf.sha256 !== f.sha256) {
        filesOk = false
        p.push(`Attachment ${f.id} missing from the file list or hash differs`)
      }
    }
    checks.push({ seq: e.seq, hashOk, fieldsOk, linkOk, anchor, filesOk, problems: p })
  }

  const head = bySeq.get(m.ledger.head_seq)
  if (head && head.hash !== m.ledger.head_hash) problems.push('Ledger head hash does not match the head event')

  const summary = {
    total: checks.length,
    hashOk: checks.filter((c) => c.hashOk).length,
    linksChecked: checks.filter((c) => c.linkOk !== null).length,
    linksOk: checks.filter((c) => c.linkOk === true).length,
    anchored: checks.filter((c) => c.anchor === 'ok').length,
    anchorMismatch: checks.filter((c) => c.anchor === 'mismatch').length,
  }
  const ok = problems.length === 0 && checks.every((c) => c.problems.length === 0)
  return { ok, events: checks, summary, problems }
}

/**
 * Fingerprint of the stable part of a manifest (everything except anchoring status, which improves over
 * time as proofs confirm). Registered with the bundle code so a manifest can be matched to its bundle.
 */
export async function manifestCoreHash(m: Manifest): Promise<string> {
  const core = {
    format: m.format,
    generated_at: m.generated_at,
    bundle: m.bundle,
    ledger: m.ledger,
    scope: m.scope,
    events: m.events.map((e) => ({ seq: e.seq, id: e.id, hash: e.hash, canonical: e.canonical })),
    files: m.files.map((f) => ({ id: f.id, sha256: f.sha256, name: f.name, size: f.size, mime: f.mime, exhibit: f.exhibit })),
  }
  return sha256Hex(JSON.stringify(core))
}
