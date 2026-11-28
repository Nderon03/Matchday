// UK GDPR erasure: removes stored files, erases workspaces the user solely owns, then the account.
import type { Config } from '@netlify/functions'
import { BUCKET, HttpError, adminClient, body, handler, json, userFromRequest } from '../lib/server'

export default handler(async (req) => {
  const b = await body<{ confirm: string }>(req)
  const { userId, email } = await userFromRequest(req)
  if ((b.confirm ?? '').trim().toLowerCase() !== email.toLowerCase()) throw new HttpError(400, 'Type your email address to confirm')
  const admin = adminClient()
  const { data: memberships } = await admin.from('workspace_members').select('workspace_id, role').eq('user_id', userId)
  let erased = 0
  for (const m of memberships ?? []) {
    if (m.role !== 'owner') continue
    const { count } = await admin.from('workspace_members').select('user_id', { count: 'exact', head: true }).eq('workspace_id', m.workspace_id).eq('role', 'owner')
    if ((count ?? 0) > 1) continue // another owner keeps the workspace
    const { data: docs } = await admin.from('documents').select('storage_path').eq('workspace_id', m.workspace_id)
    const { data: intents } = await admin.from('upload_intents').select('storage_path').eq('workspace_id', m.workspace_id).is('finalised_at', null)
    const paths = [...(docs ?? []), ...(intents ?? [])].map((d) => d.storage_path)
    for (let i = 0; i < paths.length; i += 100) {
      const r = await admin.storage.from(BUCKET).remove(paths.slice(i, i + 100))
      if (r.error) throw new HttpError(500, 'Could not delete stored files; nothing else was deleted. Please try again.')
    }
    const p = await admin.rpc('purge_workspace', { p_workspace: m.workspace_id })
    if (p.error) throw new HttpError(500, p.error.message)
    erased++
  }
  const del = await admin.auth.admin.deleteUser(userId)
  if (del.error) throw new HttpError(500, del.error.message)
  return json({ deleted: true, workspaces_erased: erased })
})

export const config: Config = { path: '/api/delete-account' }
