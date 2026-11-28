// Builds an evidence bundle PDF in the browser from sealed ledger data. Originals are fetched through
// logged, short-lived links and their fingerprints re-checked before being embedded as exhibits.
import { PDFDocument, PDFFont, PDFPage, StandardFonts, rgb } from 'pdf-lib'
import type { AnchorBatch, PropertyData } from '../data'
import { formatDate, formatGBP, formatUTC, todayISO } from '../dates'
import { analyse, PURPOSE_LABEL, type Finding } from '../gaps'
import { sha256Hex } from '../integrity/hash'
import { MANIFEST_FORMAT, manifestCoreHash, type Manifest } from '../integrity/manifest'
import { arrears, statement } from '../rent'
import { RULES_REVIEWED_ON } from '../rules/england'
import { api } from '../supabase'
import type { Bundle, DocumentRow, EvidenceEvent, Tenancy } from '../types'

const A4: [number, number] = [595.28, 841.89]
const M = 48
const INK = rgb(0.08, 0.13, 0.12)
const MUTED = rgb(0.38, 0.43, 0.42)
const BRAND = rgb(0.06, 0.24, 0.24)
const LINE = rgb(0.85, 0.83, 0.79)
const MAX_EMBED_BYTES = 120 * 1024 * 1024

// Standard PDF fonts use WinAnsi; replace anything else so text never fails to render.
const CP1252 = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ'
export function pdfSafe(s: string): string {
  return s.replace(/\r\n?/g, '\n').replace(/\t/g, '  ').replace(/[^\n\x20-\x7e\xa0-\xff]/g, (c) => (CP1252.includes(c) ? c : c === '✓' ? 'v' : '?'))
}

class Writer {
  doc: PDFDocument
  font: PDFFont
  bold: PDFFont
  mono: PDFFont
  page!: PDFPage
  y = 0
  constructor(doc: PDFDocument, font: PDFFont, bold: PDFFont, mono: PDFFont) {
    this.doc = doc
    this.font = font
    this.bold = bold
    this.mono = mono
  }
  newPage() {
    this.page = this.doc.addPage(A4)
    this.y = A4[1] - M
  }
  ensure(h: number) {
    if (this.y - h < M + 24) this.newPage()
  }
  wrap(text: string, size: number, width: number, font = this.font): string[] {
    const out: string[] = []
    for (const para of pdfSafe(text).split('\n')) {
      let line = ''
      for (const word of para.split(/(\s+)/)) {
        const test = line + word
        if (font.widthOfTextAtSize(test, size) <= width) line = test
        else {
          if (line.trim()) out.push(line.trimEnd())
          // break very long tokens (hashes, URLs)
          let w = word.trimStart()
          while (font.widthOfTextAtSize(w, size) > width) {
            let n = w.length
            while (n > 1 && font.widthOfTextAtSize(w.slice(0, n), size) > width) n--
            out.push(w.slice(0, n))
            w = w.slice(n)
          }
          line = w
        }
      }
      out.push(line.trimEnd())
    }
    return out
  }
  text(text: string, o: { size?: number; font?: PDFFont; color?: ReturnType<typeof rgb>; x?: number; width?: number; gap?: number } = {}) {
    const size = o.size ?? 10
    const font = o.font ?? this.font
    const x = o.x ?? M
    const width = o.width ?? A4[0] - M - x
    const lh = size * 1.38
    for (const l of this.wrap(text, size, width, font)) {
      this.ensure(lh)
      this.page.drawText(l, { x, y: this.y - size, size, font, color: o.color ?? INK })
      this.y -= lh
    }
    this.y -= o.gap ?? 4
  }
  heading(t: string, size = 16) {
    this.ensure(size * 3)
    this.y -= 6
    this.text(t, { size, font: this.bold, color: BRAND, gap: 8 })
  }
  rule() {
    this.ensure(12)
    this.page.drawLine({ start: { x: M, y: this.y }, end: { x: A4[0] - M, y: this.y }, thickness: 0.6, color: LINE })
    this.y -= 10
  }
  kv(rows: [string, string][], keyW = 150) {
    for (const [k, v] of rows) {
      const lines = this.wrap(v, 9.5, A4[0] - M * 2 - keyW, k.toLowerCase().includes('hash') || k.toLowerCase().includes('fingerprint') ? this.mono : this.font)
      const h = lines.length * 13 + 3
      this.ensure(h)
      this.page.drawText(pdfSafe(k), { x: M, y: this.y - 9.5, size: 9.5, font: this.bold, color: MUTED })
      lines.forEach((l, i) => this.page.drawText(l, { x: M + keyW, y: this.y - 9.5 - i * 13, size: 9.5, font: k.toLowerCase().includes('hash') || k.toLowerCase().includes('fingerprint') ? this.mono : this.font, color: INK }))
      this.y -= h
    }
    this.y -= 4
  }
  table(cols: { title: string; w: number; align?: 'right' }[], rows: string[][], size = 8.5) {
    const draw = (cells: string[], f: PDFFont, color = INK) => {
      const wrapped = cells.map((c, i) => this.wrap(c, size, cols[i].w - 6, f))
      const h = Math.max(...wrapped.map((w) => w.length)) * (size * 1.3) + 5
      this.ensure(h)
      let x = M
      wrapped.forEach((lines, i) => {
        lines.forEach((l, j) => {
          const tx = cols[i].align === 'right' ? x + cols[i].w - 6 - f.widthOfTextAtSize(l, size) : x
          this.page.drawText(l, { x: tx, y: this.y - size - j * size * 1.3, size, font: f, color })
        })
        x += cols[i].w
      })
      this.y -= h
      this.page.drawLine({ start: { x: M, y: this.y + 2 }, end: { x: A4[0] - M, y: this.y + 2 }, thickness: 0.3, color: LINE })
    }
    draw(cols.map((c) => c.title), this.bold, MUTED)
    rows.forEach((r) => {
      if (this.y < M + 40) {
        this.newPage()
        draw(cols.map((c) => c.title), this.bold, MUTED)
      }
      draw(r, this.font)
    })
    this.y -= 8
  }
}

export type BundleInput = {
  data: PropertyData
  tenancy: Tenancy
  bundle: Bundle
  anchors: AnchorBatch[]
  verifyBase: string
  onProgress?: (msg: string) => void
}

export async function generateBundle(i: BundleInput): Promise<{ pdf: Uint8Array; manifest: Manifest; manifestJson: string; manifestHash: string; findings: Finding[] }> {
  const { data, tenancy, bundle } = i
  const p = data.property
  const progress = i.onProgress ?? (() => {})
  const byId = new Map(data.events.map((e) => [e.id, e]))
  const events = bundle.event_ids.map((id) => byId.get(id)).filter((e): e is EvidenceEvent => !!e).sort((a, b) => a.seq - b.seq)
  const docsById = new Map(data.documents.map((d) => [d.id, d]))
  const proofs = new Map(data.proofs.map((pr) => [pr.event_id, pr]))
  const batches = new Map(i.anchors.map((b) => [b.id, b]))
  const tenantNames = data.tenants.filter((t) => t.tenancy_id === tenancy.id).map((t) => t.full_name)

  // exhibits in order of first reference
  const exhibitOf = new Map<string, string>()
  const exhibitDocs: DocumentRow[] = []
  for (const e of events) for (const id of e.document_ids) {
    const d = docsById.get(id)
    if (d && !exhibitOf.has(id)) {
      exhibitOf.set(id, `E${exhibitDocs.length + 1}`)
      exhibitDocs.push(d)
    }
  }

  const findings = analyse({
    purpose: bundle.purpose, tenancy, events, documents: data.documents, rules: data.rules,
    repairs: data.repairs, deliveries: data.deliveries,
    arrears: arrears(tenancy, data.rentChanges.filter((c) => c.tenancy_id === tenancy.id), data.payments.filter((x) => x.tenancy_id === tenancy.id), tenancy.end_date && tenancy.end_date < todayISO() ? tenancy.end_date : todayISO()),
    today: todayISO(),
  })

  // ---- fetch originals (logged) and re-check fingerprints
  const bytes = new Map<string, Uint8Array>()
  const fetchProblems: string[] = []
  let total = 0
  for (const [n, d] of exhibitDocs.entries()) {
    progress(`Fetching exhibit ${n + 1} of ${exhibitDocs.length}`)
    if (total + d.size_bytes > MAX_EMBED_BYTES) continue
    try {
      const { url } = await api<{ url: string }>('document-url', { document_id: d.id, download: true })
      const buf = new Uint8Array(await (await fetch(url)).arrayBuffer())
      const h = await sha256Hex(buf)
      if (h !== d.server_sha256) {
        fetchProblems.push(`${d.original_filename}: stored file fingerprint does not match the sealed record`)
        continue
      }
      bytes.set(d.id, buf)
      total += buf.length
    } catch (e) {
      fetchProblems.push(`${d.original_filename}: could not be fetched (${(e as Error).message})`)
    }
  }

  // ---- manifest
  const usedBatches = new Set<string>()
  const manifest: Manifest = {
    format: MANIFEST_FORMAT,
    generated_at: bundle.created_at,
    bundle: { code: bundle.code, purpose: bundle.purpose, verify_url: `${i.verifyBase}/verify/${bundle.code}` },
    ledger: { id: p.id, head_seq: bundle.ledger_head_seq, head_hash: bundle.ledger_head_hash, jurisdiction: p.jurisdiction },
    scope: {
      tenancy_id: tenancy.id, event_count: events.length,
      excluded_seqs: data.events.filter((e) => e.seq <= bundle.ledger_head_seq && !bundle.event_ids.includes(e.id)).map((e) => e.seq),
    },
    events: events.map((e) => {
      const pr = proofs.get(e.id)
      const b = pr ? batches.get(pr.batch_id) : undefined
      if (b) usedBatches.add(b.id)
      return { seq: e.seq, id: e.id, hash: e.hash, canonical: e.canonical, anchor: pr && b ? { root: b.merkle_root, proof: pr.path } : null }
    }),
    files: exhibitDocs.map((d) => ({ id: d.id, sha256: d.server_sha256, name: d.original_filename, size: d.size_bytes, mime: d.mime_type, exhibit: exhibitOf.get(d.id)!, embedded: false })),
    anchors: [...usedBatches].map((id) => batches.get(id)!).map((b) => ({
      root: b.merkle_root, status: b.status, bitcoin_block_height: b.bitcoin_block_height, anchored_at: b.created_at,
      ots_base64: b.ots_proof ? btoa(String.fromCharCode(...(b.ots_proof.replace(/^\\x/, '').match(/../g) ?? []).map((h) => parseInt(h, 16)))) : null,
    })),
  }

  // ---- PDF
  progress('Building PDF')
  const doc = await PDFDocument.create()
  doc.setTitle(`Letproof evidence bundle ${bundle.code}`)
  doc.setSubject(`${PURPOSE_LABEL[bundle.purpose]} · ${p.address_line1}, ${p.postcode}`)
  doc.setProducer('Letproof')
  doc.setCreationDate(new Date(bundle.created_at))
  const w = new Writer(doc, await doc.embedFont(StandardFonts.Helvetica), await doc.embedFont(StandardFonts.HelveticaBold), await doc.embedFont(StandardFonts.Courier))

  // cover
  w.newPage()
  w.page.drawRectangle({ x: 0, y: A4[1] - 200, width: A4[0], height: 200, color: BRAND })
  w.page.drawText('LETPROOF EVIDENCE BUNDLE', { x: M, y: A4[1] - 70, size: 10, font: w.bold, color: rgb(0.88, 0.64, 0.18) })
  w.page.drawText(pdfSafe(PURPOSE_LABEL[bundle.purpose]), { x: M, y: A4[1] - 110, size: 28, font: w.bold, color: rgb(1, 1, 1) })
  w.page.drawText(pdfSafe(`${p.address_line1}${p.address_line2 ? ', ' + p.address_line2 : ''}, ${p.town} ${p.postcode}`), { x: M, y: A4[1] - 140, size: 12, font: w.font, color: rgb(0.92, 0.95, 0.94) })
  w.y = A4[1] - 240
  w.kv([
    ['Bundle code', bundle.code],
    ['Verify online', manifest.bundle.verify_url],
    ['Tenancy', `${tenantNames.join(', ')} · from ${formatDate(tenancy.start_date)}${tenancy.end_date ? ` to ${formatDate(tenancy.end_date)}` : ''}`],
    ['Generated', formatUTC(bundle.created_at)],
    ['Entries included', `${events.length} of ${bundle.ledger_head_seq} in the property ledger`],
    ['Exhibits', `${exhibitDocs.length} file${exhibitDocs.length === 1 ? '' : 's'}`],
    ['Ledger head fingerprint', bundle.ledger_head_hash],
    ['Manifest fingerprint', 'printed in the footer of every page'],
  ])
  w.y -= 10
  w.text('Contents: 1. Integrity statement · 2. Findings · 3. Evidence register · 4. Chronology' + (bundle.purpose === 'possession' || bundle.purpose === 'full_record' ? ' · 5. Rent schedule' : '') + ' · Exhibits', { size: 9.5, color: MUTED })

  // integrity statement
  w.newPage()
  w.heading('1. Integrity statement')
  w.text('Each entry in this bundle was sealed by the Letproof server when it was recorded. Sealing assigns the next number in the property ledger, records the server time, and computes a SHA-256 fingerprint over the exact text of the entry, which includes the fingerprint of the previous entry and of every attached file. Entries cannot be edited or deleted through Letproof; corrections are added as separate, later entries that reference the original.', { size: 10 })
  w.text('Batches of fingerprints are combined into a Merkle tree whose root is timestamped with public OpenTimestamps calendars, which commit it to the Bitcoin blockchain. Anyone can check those proofs without relying on Letproof.', { size: 10 })
  const anchoredCount = manifest.events.filter((e) => e.anchor).length
  const confirmed = manifest.anchors.filter((a) => a.status === 'confirmed').length
  w.kv([
    ['Entries anchored', `${anchoredCount} of ${events.length}${anchoredCount < events.length ? ' (remaining entries were too recent when this bundle was generated)' : ''}`],
    ['Anchor batches', `${manifest.anchors.length} (${confirmed} confirmed in a Bitcoin block, ${manifest.anchors.length - confirmed} pending)`],
    ['Excluded entries', manifest.scope.excluded_seqs.length ? `${manifest.scope.excluded_seqs.length} ledger entries outside this bundle's scope (numbers listed in the manifest)` : 'None'],
  ])
  w.heading('What this does and does not show', 12)
  w.text('It shows: that the entries and attached files are unchanged since they were sealed; the order in which they were recorded; the server time of recording; and, once anchored, that they existed no later than the anchoring Bitcoin block time.', { size: 9.5 })
  w.text('It does not show: that the content of an entry is true or complete; that a photo depicts what is claimed; that a date entered by a person ("occurred") is correct; or that a document was legally served. Both the declared date and the server recording time are shown for every entry. Whether evidence is admissible and how much weight it carries is a matter for the court, tribunal or adjudicator.', { size: 9.5 })
  w.heading('How to verify', 12)
  w.text(`1. Visit ${i.verifyBase}/verify and enter code ${bundle.code}, or upload the manifest attached to this PDF (letproof-manifest-${bundle.code}.json).`, { size: 9.5 })
  w.text('2. The verifier recomputes every fingerprint and link in your browser and checks each Merkle proof against the anchored roots.', { size: 9.5 })
  w.text('3. To check an exhibit, drop the original file on the verifier; its SHA-256 must equal the fingerprint listed in the evidence register.', { size: 9.5 })
  w.text('4. Independently: the manifest format is published (docs/VERIFICATION.md). The OpenTimestamps proof for each root can be checked with the standard client: ots verify -d <root> proof.ots', { size: 9.5 })
  if (fetchProblems.length) {
    w.heading('Exhibit retrieval problems', 12)
    fetchProblems.forEach((x) => w.text(`· ${x}`, { size: 9.5 }))
  }

  // findings
  w.newPage()
  w.heading('2. Findings: records present and missing')
  w.text(`Automatically generated from what is recorded in Letproof for this tenancy, using rules last reviewed ${RULES_REVIEWED_ON}. These are prompts to check, not legal conclusions.`, { size: 9, color: MUTED })
  if (!findings.length) w.text('No missing records or inconsistencies were detected for this purpose.', { size: 10 })
  for (const f of findings) {
    w.text(`${f.level === 'missing' ? 'MISSING' : f.level === 'check' ? 'CHECK' : 'NOTE'}  ${f.title}`, { size: 10, font: w.bold, color: f.level === 'missing' ? rgb(0.6, 0.18, 0.15) : f.level === 'check' ? rgb(0.55, 0.36, 0.05) : BRAND, gap: 1 })
    if (f.detail) w.text(f.detail, { size: 9.5, color: MUTED, x: M + 12 })
  }

  // register
  w.newPage()
  w.heading('3. Evidence register')
  w.table(
    [{ title: 'No.', w: 34 }, { title: 'Occurred', w: 62 }, { title: 'Recorded (UTC)', w: 78 }, { title: 'Entry', w: 186 }, { title: 'By', w: 82 }, { title: 'Exhibits', w: 57 }],
    events.map((e) => [
      `#${e.seq}`, formatDate(e.occurred_at), formatUTC(e.recorded_at).slice(0, 16),
      `${e.nature === 'annotation' ? '[Annotation] ' : e.nature === 'system' ? '[System] ' : ''}${e.title}`, e.actor_label,
      e.document_ids.map((id) => exhibitOf.get(id)).filter(Boolean).join(', '),
    ]),
  )

  // chronology
  w.newPage()
  w.heading('4. Chronology')
  for (const e of events) {
    w.ensure(80)
    w.rule()
    w.text(`#${e.seq}  ${e.title}`, { size: 11, font: w.bold, gap: 2 })
    w.text(`${e.nature === 'annotation' ? 'ANNOTATION added later · ' : e.nature === 'system' ? 'Recorded automatically · ' : 'Original entry · '}${e.actor_label} · occurred ${formatDate(e.occurred_at)} · sealed ${formatUTC(e.recorded_at)}`, { size: 8.5, color: MUTED, gap: 4 })
    if (e.body) w.text(e.body, { size: 9.5 })
    if (e.annotates) {
      const orig = byId.get(e.annotates)
      w.text(`Annotates entry #${orig?.seq ?? '?'}`, { size: 8.5, color: MUTED })
    }
    for (const id of e.document_ids) {
      const d = docsById.get(id)
      if (d) w.text(`Exhibit ${exhibitOf.get(id)}: ${d.original_filename} · SHA-256 ${d.server_sha256}`, { size: 8, font: w.mono, color: MUTED })
    }
    w.text(`Fingerprint ${e.hash}`, { size: 7.5, font: w.mono, color: MUTED, gap: 6 })
  }

  // rent schedule
  if (bundle.purpose === 'possession' || bundle.purpose === 'full_record') {
    const changes = data.rentChanges.filter((c) => c.tenancy_id === tenancy.id)
    const pays = data.payments.filter((x) => x.tenancy_id === tenancy.id)
    const asOf = tenancy.end_date && tenancy.end_date < todayISO() ? tenancy.end_date : todayISO()
    const a = arrears(tenancy, changes, pays, asOf)
    w.newPage()
    w.heading('5. Rent schedule')
    w.text(`Calculated from the tenancy terms, recorded rent changes and recorded payments, as at ${formatDate(asOf)}. Rent is treated as due in advance on each due date from the start of the tenancy.`, { size: 9, color: MUTED })
    w.kv([['Total due', formatGBP(a.totalDue)], ['Total received', formatGBP(a.totalPaid)], ['Balance', `${formatGBP(a.balance)}${a.balance > 0 ? ` (about ${a.monthsOwed} months of the current rent)` : ''}`]])
    w.table(
      [{ title: 'Date', w: 70 }, { title: 'Entry', w: 215 }, { title: 'Due', w: 72, align: 'right' }, { title: 'Paid', w: 72, align: 'right' }, { title: 'Balance', w: 70, align: 'right' }],
      statement(tenancy, changes, pays, asOf).map((r) => [formatDate(r.date), r.description, r.debit ? formatGBP(r.debit) : '', r.credit ? formatGBP(r.credit) : '', formatGBP(r.balance)]),
    )
    const voided = pays.filter((x) => x.voided_at)
    if (voided.length) {
      w.text('Voided payment entries (excluded from the balance):', { size: 9, font: w.bold })
      voided.forEach((v) => w.text(`${formatDate(v.paid_on)} ${formatGBP(v.amount_pence)}: ${v.void_reason}`, { size: 9 }))
    }
  }

  // exhibits
  for (const d of exhibitDocs) {
    progress(`Embedding ${exhibitOf.get(d.id)}`)
    w.newPage()
    w.heading(`Exhibit ${exhibitOf.get(d.id)}`, 18)
    w.kv([
      ['File', d.original_filename], ['Type', d.mime_type], ['Size', `${d.size_bytes.toLocaleString('en-GB')} bytes`],
      ['Uploaded by', d.uploaded_by_type === 'tenant' ? `${d.uploaded_by_tenant_label} (tenant)` : 'Landlord / member'],
      ['Uploaded (sealed)', formatUTC(d.uploaded_at)], ['SHA-256 fingerprint', d.server_sha256],
    ])
    const b = bytes.get(d.id)
    const mf = manifest.files.find((f) => f.id === d.id)!
    if (!b) {
      w.text('The original file is not embedded in this PDF (too large, or could not be retrieved). Its fingerprint above identifies the exact original, available on request.', { size: 9.5, color: MUTED })
      continue
    }
    try {
      if (d.mime_type === 'image/jpeg' || d.mime_type === 'image/png') {
        const img = d.mime_type === 'image/png' ? await doc.embedPng(b) : await doc.embedJpg(b)
        const maxW = A4[0] - M * 2
        const maxH = w.y - M - 30
        const s = Math.min(maxW / img.width, maxH / img.height, 1)
        w.page.drawImage(img, { x: M, y: w.y - img.height * s, width: img.width * s, height: img.height * s })
        mf.embedded = true
      } else if (d.mime_type === 'application/pdf') {
        const src = await PDFDocument.load(b, { ignoreEncryption: false })
        const pages = await doc.copyPages(src, src.getPageIndices())
        pages.forEach((pg) => doc.addPage(pg))
        w.text(`The ${pages.length} page${pages.length === 1 ? '' : 's'} of this PDF follow${pages.length === 1 ? 's' : ''}.`, { size: 9.5, color: MUTED })
        mf.embedded = true
      } else {
        w.text(`This file type (${d.mime_type}) cannot be shown inside a PDF. The original is attached to this PDF as a file and identified by its fingerprint.`, { size: 9.5, color: MUTED })
        await doc.attach(b, d.original_filename, { mimeType: d.mime_type, description: `Exhibit ${exhibitOf.get(d.id)}` })
        mf.embedded = true
      }
    } catch {
      w.text('This file could not be rendered in the PDF (it may be protected or damaged). Its fingerprint above identifies the exact original.', { size: 9.5, color: MUTED })
    }
  }

  const manifestHash = await manifestCoreHash(manifest)
  // put the manifest fingerprint on the integrity page footer of every page
  const pages = doc.getPages()
  pages.forEach((pg, idx) => {
    pg.drawText(pdfSafe(`Letproof bundle ${bundle.code} · manifest ${manifestHash.slice(0, 16)}… · page ${idx + 1} of ${pages.length}`), { x: M, y: 22, size: 7.5, font: w.font, color: MUTED })
  })
  const manifestJson = JSON.stringify(manifest, null, 2)
  await doc.attach(new TextEncoder().encode(manifestJson), `letproof-manifest-${bundle.code}.json`, { mimeType: 'application/json', description: 'Machine-readable verification manifest' })
  const pdf = await doc.save()
  return { pdf, manifest, manifestJson, manifestHash, findings }
}

export function downloadBlob(data: Uint8Array | string, filename: string, type: string) {
  const blob = new Blob([data as BlobPart], { type })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 4000)
}
