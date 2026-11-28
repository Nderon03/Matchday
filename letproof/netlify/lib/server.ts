// Shared helpers for Netlify Functions (v2, Web Request/Response API).
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

export const env = (k: string): string | undefined => {
  const v = process.env[k]
  return v && v.trim() !== '' ? v.trim() : undefined
}

export function requireEnv(k: string): string {
  const v = env(k)
  if (!v) throw new HttpError(503, `Server is not configured (${k} missing)`)
  return v
}

export class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers },
  })
}

export function handler(fn: (req: Request) => Promise<Response>) {
  return async (req: Request): Promise<Response> => {
    try {
      return await fn(req)
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status)
      console.error(e)
      return json({ error: 'Something went wrong on our side. Please try again.' }, 500)
    }
  }
}

export async function body<T>(req: Request): Promise<T> {
  if (req.method !== 'POST') throw new HttpError(405, 'Use POST')
  try {
    return (await req.json()) as T
  } catch {
    throw new HttpError(400, 'Invalid JSON body')
  }
}

const supabaseUrl = () => requireEnv('SUPABASE_URL')

export function adminClient(): SupabaseClient {
  return createClient(supabaseUrl(), requireEnv('SUPABASE_SERVICE_ROLE_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
  })
}

/** Client acting as the signed-in user, so Row Level Security applies to every query. */
export async function userFromRequest(req: Request): Promise<{ client: SupabaseClient; userId: string; email: string }> {
  const auth = req.headers.get('authorization') ?? ''
  const token = auth.replace(/^Bearer\s+/i, '')
  if (!token) throw new HttpError(401, 'Sign in required')
  const client = createClient(supabaseUrl(), requireEnv('SUPABASE_ANON_KEY'), {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${token}` } },
  })
  const { data, error } = await client.auth.getUser(token)
  if (error || !data.user) throw new HttpError(401, 'Your session has expired. Please sign in again.')
  return { client, userId: data.user.id, email: data.user.email ?? '' }
}

export async function requireRank(client: SupabaseClient, workspaceId: string, min: number) {
  const { data, error } = await client.rpc('ws_role_rank', { p_workspace: workspaceId })
  if (error) throw new HttpError(500, error.message)
  if ((data as number) < min) throw new HttpError(403, 'You do not have permission to do that')
}

export async function memberLabel(admin: SupabaseClient, userId: string, email: string): Promise<string> {
  const { data } = await admin.from('profiles').select('full_name').eq('id', userId).single()
  return data?.full_name?.trim() || email || 'Member'
}

export const ALLOWED_MIME = new Set([
  'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif', 'video/mp4', 'video/quicktime', 'video/webm',
  'application/pdf', 'text/plain', 'message/rfc822',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/msword',
])
export const MAX_BYTES = 50 * 1024 * 1024
export const BUCKET = 'evidence'

export function appUrl(): string {
  return (env('APP_URL') ?? env('URL') ?? 'http://localhost:5173').replace(/\/$/, '')
}

export function isUuid(s: unknown): s is string {
  return typeof s === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s)
}

export async function sha256HexOf(buf: ArrayBuffer): Promise<string> {
  const d = new Uint8Array(await crypto.subtle.digest('SHA-256', buf))
  return Array.from(d, (b) => b.toString(16).padStart(2, '0')).join('')
}
