// Scheduled daily: weekly digest email of compliance items that are overdue or due within 30 days.
// Sends nothing unless RESEND_API_KEY and EMAIL_FROM are configured.
import type { Config } from '@netlify/functions'
import { daysBetween, formatDate, todayISO } from '../../src/lib/dates'
import { evaluate, type RuleResult } from '../../src/lib/rules/england'
import type { ComplianceRecord, Delivery, Property, Tenancy } from '../../src/lib/types'
import { adminClient, appUrl, env } from '../lib/server'

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!)

export function dueItems(results: RuleResult[], today: string) {
  return results.filter((r) => r.state === 'overdue' || (r.state === 'due_soon' && r.dueOn && daysBetween(today, r.dueOn) <= 30) || r.state === 'attention')
}

export default async () => {
  const key = env('RESEND_API_KEY')
  const from = env('EMAIL_FROM')
  if (!key || !from) return new Response('email not configured', { status: 200 })
  const admin = adminClient()
  const today = todayISO()
  const weekAgo = new Date(Date.now() - 6.5 * 86400000).toISOString()

  const { data: members } = await admin.from('workspace_members').select('workspace_id, user_id, role').in('role', ['owner', 'manager'])
  for (const m of members ?? []) {
    const { data: profile } = await admin.from('profiles').select('reminder_emails, full_name').eq('id', m.user_id).single()
    if (!profile?.reminder_emails) continue
    const { count: recent } = await admin.from('reminder_log').select('id', { count: 'exact', head: true }).eq('user_id', m.user_id).gte('sent_at', weekAgo)
    if ((recent ?? 0) > 0) continue
    const { data: props } = await admin.from('properties').select('*').eq('workspace_id', m.workspace_id).is('archived_at', null)
    const lines: { property: Property; items: RuleResult[] }[] = []
    for (const p of (props ?? []) as Property[]) {
      const [{ data: t }, { data: r }, { data: d }] = await Promise.all([
        admin.from('tenancies').select('*').eq('property_id', p.id),
        admin.from('compliance_records').select('*').eq('property_id', p.id),
        admin.from('deliveries').select('*').eq('property_id', p.id),
      ])
      const items = dueItems(evaluate({ property: p, tenancies: (t ?? []) as Tenancy[], records: (r ?? []) as ComplianceRecord[], deliveries: (d ?? []) as Delivery[], today }), today)
      if (items.length) lines.push({ property: p, items })
    }
    if (!lines.length) continue
    const { data: u } = await admin.auth.admin.getUserById(m.user_id)
    const to = u.user?.email
    if (!to) continue
    const total = lines.reduce((n, l) => n + l.items.length, 0)
    const html = `<div style="font-family:system-ui,sans-serif;max-width:560px">
      <h2 style="margin:0 0 8px">${total} item${total === 1 ? '' : 's'} need attention</h2>
      <p style="color:#555">Your weekly Letproof summary for ${formatDate(today)}.</p>
      ${lines.map((l) => `<h3 style="margin:20px 0 6px">${esc(l.property.nickname || l.property.address_line1)}, ${esc(l.property.postcode)}</h3><ul>${l.items
        .map((i) => `<li><strong>${esc(i.title)}</strong> — ${esc(i.headline)}</li>`).join('')}</ul>`).join('')}
      <p><a href="${appUrl()}/app" style="background:#0f3d3e;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none">Open Letproof</a></p>
      <p style="color:#888;font-size:12px">Letproof keeps records and reminders; it does not give legal advice. Turn these emails off in Settings.</p></div>`
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'content-type': 'application/json' },
      body: JSON.stringify({ from, to, subject: `Letproof: ${total} compliance item${total === 1 ? '' : 's'} to check`, html }),
    })
    if (res.ok) await admin.from('reminder_log').insert({ workspace_id: m.workspace_id, user_id: m.user_id, digest_date: today, item_count: total })
    else console.error('resend failed', res.status, await res.text())
  }
  return new Response(null, { status: 204 })
}

export const config: Config = { schedule: '0 7 * * *' }
