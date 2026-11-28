// Upload an ORIGINAL file (never re-encoded or compressed: evidence must stay byte-identical).
// 1) hash locally  2) server issues a one-time URL  3) upload  4) server re-hashes and seals the event.
import { sha256File } from './integrity/hash'
import { api, supabase } from './supabase'
import type { DocumentRow } from './types'

export const MAX_UPLOAD_BYTES = 50 * 1024 * 1024
export const ACCEPT = 'image/jpeg,image/png,image/webp,image/heic,image/heif,video/mp4,video/quicktime,video/webm,application/pdf,text/plain,message/rfc822,.docx,.doc,.eml'

function mimeOf(f: File): string {
  if (f.type) return f.type
  const ext = f.name.split('.').pop()?.toLowerCase()
  return ({ heic: 'image/heic', heif: 'image/heif', eml: 'message/rfc822', docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', doc: 'application/msword', txt: 'text/plain', pdf: 'application/pdf' } as Record<string, string>)[ext ?? ''] ?? 'application/octet-stream'
}

export type UploadTarget =
  | { propertyId: string; tenancyId: string | null; category?: string; note?: string }
  | { portalToken: string; tenantName: string; category?: string; note?: string }

export type UploadResult = { document: DocumentRow; event: { seq: number; hash: string; recorded_at: string } }

export async function uploadOriginal(file: File, target: UploadTarget, onStage?: (s: 'hashing' | 'uploading' | 'verifying') => void): Promise<UploadResult> {
  if (file.size > MAX_UPLOAD_BYTES) throw new Error(`${file.name} is larger than 50 MB`)
  if (file.size === 0) throw new Error(`${file.name} is empty`)
  onStage?.('hashing')
  const sha256 = await sha256File(file)
  const mime = mimeOf(file)
  const portal = 'portalToken' in target
  const intent = await api<{ intent_id: string; path: string; token: string }>(
    'upload-url',
    portal
      ? { portal_token: target.portalToken, tenant_name: target.tenantName, filename: file.name, mime, size: file.size, sha256 }
      : { property_id: target.propertyId, tenancy_id: target.tenancyId, filename: file.name, mime, size: file.size, sha256 },
    { auth: !portal },
  )
  onStage?.('uploading')
  const up = await supabase.storage.from('evidence').uploadToSignedUrl(intent.path, intent.token, file, { contentType: mime })
  if (up.error) throw new Error(`Upload of ${file.name} failed: ${up.error.message}`)
  onStage?.('verifying')
  return api<UploadResult>(
    'finalize-upload',
    portal
      ? { intent_id: intent.intent_id, portal_token: target.portalToken, tenant_name: target.tenantName, category: target.category, note: target.note }
      : { intent_id: intent.intent_id, category: target.category, note: target.note },
    { auth: !portal },
  )
}

export async function openDocument(documentId: string, download = false) {
  // open the tab synchronously so pop-up blockers allow it, then point it at the signed URL
  const w = download ? null : window.open('about:blank', '_blank')
  try {
    const { url } = await api<{ url: string }>('document-url', { document_id: documentId, download })
    if (w) w.location.href = url
    else window.location.href = url
  } catch (e) {
    w?.close()
    throw e
  }
}

export function formatBytes(n: number) {
  if (n < 1024) return `${n} B`
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`
  return `${(n / 1024 / 1024).toFixed(1)} MB`
}
