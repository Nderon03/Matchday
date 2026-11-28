#!/usr/bin/env node
// Letproof offline bundle verifier. No dependencies, no network, no Letproof servers.
//
//   node verify-bundle.mjs letproof-manifest-CODE.json [folder-of-original-files]
//
// Checks: every entry's SHA-256 over its exact canonical text, the hash links between consecutive
// entries, every Merkle inclusion proof against the listed anchor roots, and (optionally) that original
// files match the fingerprints in the manifest. It also writes each anchor's .ots proof so you can run
// `ots verify -d <root> <file>.ots` with the OpenTimestamps client to check it against Bitcoin.
// Specification: docs/VERIFICATION.md

import { createHash } from 'node:crypto'
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { basename, join } from 'node:path'

const sha256 = (b) => createHash('sha256').update(b).digest()
const hex = (b) => Buffer.from(b).toString('hex')

function rootFromProof(eventHash, proof) {
  let h = sha256(Buffer.concat([Buffer.from([0]), Buffer.from(eventHash, 'hex')]))
  for (const s of proof) {
    const sib = Buffer.from(s.hash, 'hex')
    h = sha256(Buffer.concat([Buffer.from([1]), s.side === 'L' ? sib : h, s.side === 'L' ? h : sib]))
  }
  return hex(h)
}

const [manifestPath, filesDir] = process.argv.slice(2)
if (!manifestPath) {
  console.error('Usage: node verify-bundle.mjs <manifest.json> [originals-folder]')
  process.exit(2)
}
const m = JSON.parse(readFileSync(manifestPath, 'utf8'))
let failures = 0
const fail = (msg) => { failures++; console.log(`  ✗ ${msg}`) }

console.log(`Letproof bundle ${m.bundle?.code} (${m.bundle?.purpose}), format ${m.format}`)
if (m.format !== 'letproof-bundle/1') fail(`unknown format ${m.format}`)

const roots = new Set((m.anchors ?? []).map((a) => a.root))
const bySeq = new Map(m.events.map((e) => [e.seq, e]))
const fileHashes = new Map((m.files ?? []).map((f) => [f.id, f.sha256]))
let hashOk = 0, linksChecked = 0, anchored = 0
for (const e of [...m.events].sort((a, b) => a.seq - b.seq)) {
  if (hex(sha256(Buffer.from(e.canonical, 'utf8'))) !== e.hash) { fail(`#${e.seq}: fingerprint does not match its canonical text`); continue }
  hashOk++
  const c = JSON.parse(e.canonical)
  if (c.seq !== e.seq || c.id !== e.id || c.ledger !== m.ledger.id) fail(`#${e.seq}: number, id or ledger mismatch`)
  const prev = bySeq.get(e.seq - 1)
  if (e.seq === 1 || prev) {
    linksChecked++
    if (c.prev !== (e.seq === 1 ? null : prev.hash)) fail(`#${e.seq}: link to previous entry broken`)
  }
  for (const f of c.files ?? []) if (fileHashes.get(f.id) !== f.sha256) fail(`#${e.seq}: attachment ${f.name} not listed with the same fingerprint`)
  if (e.anchor) {
    if (rootFromProof(e.hash, e.anchor.proof) !== e.anchor.root || !roots.has(e.anchor.root)) fail(`#${e.seq}: Merkle proof does not reach a listed root`)
    else anchored++
  }
}
console.log(`  ${hashOk}/${m.events.length} fingerprints recomputed · ${linksChecked} links checked · ${anchored}/${m.events.length} entries proven in an anchor root`)
if (m.scope?.excluded_seqs?.length) console.log(`  ${m.scope.excluded_seqs.length} ledger entries are outside this bundle's scope (listed in the manifest)`)

for (const a of m.anchors ?? []) {
  if (!a.ots_base64) continue
  const out = `${basename(manifestPath, '.json')}-${a.root.slice(0, 16)}.ots`
  writeFileSync(out, Buffer.from(a.ots_base64, 'base64'))
  console.log(`  anchor ${a.root.slice(0, 16)}… (${a.status}${a.bitcoin_block_height ? `, block ${a.bitcoin_block_height}` : ''}) → wrote ${out}; check with: ots verify -d ${a.root} ${out}`)
}

if (filesDir && existsSync(filesDir)) {
  const wanted = new Map((m.files ?? []).map((f) => [f.sha256, f]))
  for (const name of readdirSync(filesDir)) {
    const p = join(filesDir, name)
    if (!statSync(p).isFile()) continue
    const h = hex(sha256(readFileSync(p)))
    const f = wanted.get(h)
    console.log(f ? `  ✓ ${name} is identical to exhibit ${f.exhibit} (${f.name})` : `  · ${name} does not match any exhibit`)
  }
}

console.log(failures ? `\nFAILED: ${failures} problem(s) found.` : '\nPASSED: the manifest is internally consistent and every entry is unchanged since sealing.')
console.log('This checks integrity only; it does not establish that the content is true or that any notice was validly served.')
process.exit(failures ? 1 : 0)
