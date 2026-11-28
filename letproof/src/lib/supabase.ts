import { createClient } from '@supabase/supabase-js'

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined
const key = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined

export const configured = !!(url && key)

export const supabase = createClient(url ?? 'http://localhost', key ?? 'missing', {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce' },
})

/** Postgres/PostgREST errors → a sentence a landlord can act on. */
export function friendlyError(e: unknown): string {
  const msg = (e as { message?: string })?.message ?? String(e)
  if (/PROPERTY_LIMIT/.test(msg)) return msg.replace(/^PROPERTY_LIMIT:\s*/, 'Your plan limit is reached: ') + '. Upgrade or archive a property to add another.'
  if (/BUNDLE_LOCKED/.test(msg)) return 'A bundle pass or paid plan is needed to export a verifiable bundle.'
  if (/PORTAL_NOT_FOUND/.test(msg)) return 'This portal link is not active. Ask your landlord for a new link.'
  if (/not permitted/.test(msg)) return 'You do not have permission to do that.'
  if (/Failed to fetch|NetworkError|Load failed/i.test(msg)) return 'Could not reach the server. Check your connection and try again.'
  if (/JWT|session/i.test(msg)) return 'Your session has expired. Please sign in again.'
  return msg.length > 200 ? 'Something went wrong. Please try again.' : msg.charAt(0).toUpperCase() + msg.slice(1)
}

export async function rpc<T>(fn: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args)
  if (error) throw new Error(friendlyError(error))
  return data as T
}

/** Call a server function (Netlify) with the current session. */
export async function api<T>(name: string, payload: unknown, opts: { auth?: boolean } = { auth: true }): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' }
  if (opts.auth !== false) {
    const { data } = await supabase.auth.getSession()
    if (data.session) headers.authorization = `Bearer ${data.session.access_token}`
  }
  let res: Response
  try {
    res = await fetch(`/api/${name}`, { method: 'POST', headers, body: JSON.stringify(payload) })
  } catch (e) {
    throw new Error(friendlyError(e))
  }
  const text = await res.text()
  let body: { error?: string } & Record<string, unknown> = {}
  try {
    body = text ? JSON.parse(text) : {}
  } catch {
    /* non-JSON (e.g. function not deployed) */
  }
  if (!res.ok) throw new Error(body.error ?? (res.status === 404 ? 'This feature is not available on this deployment.' : `Request failed (${res.status})`))
  return body as T
}
