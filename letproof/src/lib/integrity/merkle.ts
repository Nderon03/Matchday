// Merkle tree over evidence-event hashes, used to anchor many events with one public timestamp.
//
// Domain-separated like RFC 6962 so a leaf can never be confused with an interior node:
//   leaf  = SHA256(0x00 || eventHash)
//   node  = SHA256(0x01 || left || right)
// An odd node at the end of a level is promoted unchanged to the next level (no duplication,
// which avoids the CVE-2012-2459 class of ambiguity).

import { bytesToHex, concatBytes, hexToBytes, sha256Bytes } from './hash'

export type ProofStep = { side: 'L' | 'R'; hash: string } // side = where the SIBLING sits

const LEAF = new Uint8Array([0])
const NODE = new Uint8Array([1])

export async function leafHash(eventHashHex: string): Promise<Uint8Array> {
  return sha256Bytes(concatBytes(LEAF, hexToBytes(eventHashHex)))
}

async function nodeHash(l: Uint8Array, r: Uint8Array): Promise<Uint8Array> {
  return sha256Bytes(concatBytes(NODE, l, r))
}

export async function buildMerkle(eventHashes: string[]): Promise<{ root: string; proofs: ProofStep[][] }> {
  if (eventHashes.length === 0) throw new Error('no leaves')
  let level = await Promise.all(eventHashes.map(leafHash))
  // positions[i] = index of leaf i's ancestor in the current level
  const positions = eventHashes.map((_, i) => i)
  const proofs: ProofStep[][] = eventHashes.map(() => [])
  while (level.length > 1) {
    const next: Uint8Array[] = []
    for (let i = 0; i < level.length; i += 2) {
      if (i + 1 < level.length) next.push(await nodeHash(level[i], level[i + 1]))
      else next.push(level[i])
    }
    for (let leaf = 0; leaf < positions.length; leaf++) {
      const p = positions[leaf]
      const isRight = p % 2 === 1
      const sib = isRight ? p - 1 : p + 1
      if (sib < level.length) proofs[leaf].push({ side: isRight ? 'L' : 'R', hash: bytesToHex(level[sib]) })
      positions[leaf] = Math.floor(p / 2)
    }
    level = next
  }
  return { root: bytesToHex(level[0]), proofs }
}

export async function rootFromProof(eventHashHex: string, proof: ProofStep[]): Promise<string> {
  let h = await leafHash(eventHashHex)
  for (const step of proof) {
    const sib = hexToBytes(step.hash)
    h = step.side === 'L' ? await nodeHash(sib, h) : await nodeHash(h, sib)
  }
  return bytesToHex(h)
}
