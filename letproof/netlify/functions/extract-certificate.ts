// AI certificate reader: suggests the type, dates and reference of an uploaded safety certificate.
// The result is only a SUGGESTION shown to the landlord, who must confirm or correct it before it is
// recorded. Nothing is written to the evidence ledger from here.
import Anthropic from '@anthropic-ai/sdk'
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod'
import type { Config } from '@netlify/functions'
import { z } from 'zod'
import { BUCKET, HttpError, adminClient, body, handler, isUuid, json, requireEnv, requireRank, userFromRequest } from '../lib/server'

const MODEL = 'claude-opus-5-5'
const SUPPORTED = new Set(['application/pdf', 'image/jpeg', 'image/png', 'image/webp'])
const MAX_AI_BYTES = 20 * 1024 * 1024

const Extraction = z.object({
  certificate_type: z.enum(['gas_safety', 'eicr', 'epc', 'hmo_licence', 'selective_licence', 'other', 'unreadable']),
  issue_or_inspection_date: z.string().nullable().describe('Date of the inspection or issue, YYYY-MM-DD, exactly as printed'),
  expiry_or_next_due_date: z.string().nullable().describe('Expiry / next inspection due date if printed, YYYY-MM-DD, else null'),
  reference: z.string().nullable().describe('Certificate, report or licence number if printed'),
  property_address: z.string().nullable(),
  engineer_or_assessor: z.string().nullable().describe('Name and registration number (e.g. Gas Safe ID) if printed'),
  epc_band: z.enum(['A', 'B', 'C', 'D', 'E', 'F', 'G']).nullable(),
  overall_result: z.enum(['satisfactory', 'unsatisfactory', 'not_stated']).describe('For EICR or gas records, the overall outcome as printed'),
  defects_noted: z.array(z.string()).describe('Defects, C1/C2/FI codes or appliance failures listed, short phrases'),
  confidence: z.enum(['high', 'medium', 'low']),
  notes: z.string().describe('Anything unclear or illegible, in one or two sentences'),
})

const PROMPT = `You are reading a document uploaded by a UK residential landlord. Identify whether it is a gas safety record (CP12/landlord gas safety record), an electrical installation condition report (EICR), an energy performance certificate (EPC), an HMO or selective licence, or something else.
Extract only what is printed on the document. Never infer or calculate a date that is not printed; use null instead. Dates must be YYYY-MM-DD. If the document is not a certificate or is unreadable, say so in certificate_type.`

export default handler(async (req) => {
  const b = await body<{ document_id: string }>(req)
  if (!isUuid(b.document_id)) throw new HttpError(400, 'Document not found')
  const apiKey = requireEnv('ANTHROPIC_API_KEY')
  const { client, userId } = await userFromRequest(req)
  const { data: doc } = await client.from('documents').select('id, workspace_id, storage_path, mime_type, size_bytes').eq('id', b.document_id).single()
  if (!doc) throw new HttpError(404, 'Document not found')
  await requireRank(client, doc.workspace_id, 2)
  if (!SUPPORTED.has(doc.mime_type)) throw new HttpError(415, 'The certificate reader works with PDFs and photos (JPEG, PNG, WebP).')
  if (doc.size_bytes > MAX_AI_BYTES) throw new HttpError(413, 'This file is too large for the certificate reader (20 MB maximum).')

  const admin = adminClient()
  // modest per-workspace limit to protect costs
  const since = new Date(Date.now() - 86400000).toISOString()
  const { count } = await admin.from('ai_extractions').select('id', { count: 'exact', head: true }).eq('workspace_id', doc.workspace_id).gte('created_at', since)
  if ((count ?? 0) >= 30) throw new HttpError(429, 'Daily limit for the certificate reader reached. Please enter the details manually.')

  const dl = await admin.storage.from(BUCKET).download(doc.storage_path)
  if (dl.error || !dl.data) throw new HttpError(500, 'Could not read the stored file')
  const data = Buffer.from(await dl.data.arrayBuffer()).toString('base64')
  const source =
    doc.mime_type === 'application/pdf'
      ? ({ type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } } as const)
      : ({ type: 'image', source: { type: 'base64', media_type: doc.mime_type as 'image/jpeg' | 'image/png' | 'image/webp', data } } as const)

  const anthropic = new Anthropic({ apiKey, timeout: 25_000, maxRetries: 1 })
  let response
  try {
    response = await anthropic.beta.messages.parse({
      model: MODEL,
      max_tokens: 4000,
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      output_config: { effort: 'low', format: betaZodOutputFormat(Extraction) },
      messages: [{ role: 'user', content: [source, { type: 'text', text: PROMPT }] }],
    })
  } catch (e) {
    if (e instanceof Anthropic.RateLimitError) throw new HttpError(429, 'The certificate reader is busy. Please try again in a minute.')
    if (e instanceof Anthropic.APIConnectionError) throw new HttpError(504, 'The certificate reader did not respond in time. Please enter the details manually.')
    if (e instanceof Anthropic.APIError) {
      console.error('anthropic error', e.status, e.message)
      throw new HttpError(502, 'The certificate reader could not process this file.')
    }
    throw e
  }
  if (response.stop_reason === 'refusal' || !response.parsed_output) {
    throw new HttpError(422, 'The certificate reader could not read this document. Please enter the details manually.')
  }
  const result = response.parsed_output
  await admin.from('ai_extractions').insert({ workspace_id: doc.workspace_id, document_id: doc.id, model: response.model, result, created_by: userId })
  return json({ suggestion: result, model: response.model })
})

export const config: Config = { path: '/api/extract-certificate' }
