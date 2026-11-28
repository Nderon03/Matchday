// SHA-256 helpers that work identically in the browser, Node 20+ and Netlify functions (WebCrypto).

export function hexToBytes(hex: string): Uint8Array {
  if (!/^([0-9a-f]{2})*$/i.test(hex)) throw new Error('invalid hex')
  const out = new Uint8Array(hex.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16)
  return out
}

export function bytesToHex(bytes: Uint8Array): string {
  let s = ''
  for (const b of bytes) s += b.toString(16).padStart(2, '0')
  return s
}

export function concatBytes(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let o = 0
  for (const p of parts) {
    out.set(p, o)
    o += p.length
  }
  return out
}

export async function sha256Bytes(data: Uint8Array | ArrayBuffer): Promise<Uint8Array> {
  const buf = data instanceof Uint8Array ? data : new Uint8Array(data)
  return new Uint8Array(await crypto.subtle.digest('SHA-256', buf as BufferSource))
}

export async function sha256Hex(data: Uint8Array | ArrayBuffer | string): Promise<string> {
  const bytes = typeof data === 'string' ? new TextEncoder().encode(data) : data
  return bytesToHex(await sha256Bytes(bytes))
}

/** Hash a File/Blob in the browser. Files are capped at 50 MB so a single digest is fine. */
export async function sha256File(file: Blob): Promise<string> {
  return sha256Hex(await file.arrayBuffer())
}
