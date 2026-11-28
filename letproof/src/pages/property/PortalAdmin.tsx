import { useState } from 'react'
import { Icon } from '../../components/icons'
import { Badge, Button, Card, EmptyState, Notice, Textarea, useToast } from '../../components/ui'
import { formatDateTime } from '../../lib/dates'
import { rpc } from '../../lib/supabase'
import { useProp } from './context'

export function PortalTab() {
  const { tenancy, tenancyTenants, messages, deliveries, refresh } = useProp()
  const toast = useToast()
  const [body, setBody] = useState('')
  const [busy, setBusy] = useState(false)
  if (!tenancy) return <EmptyState icon="link" title="No tenancy yet">Each tenancy gets its own private portal link for the tenants.</EmptyState>
  const link = `${location.origin}/portal/${tenancy.portal_token}`
  const thread = messages.filter((m) => m.tenancy_id === tenancy.id)
  const shared = deliveries.filter((d) => d.tenancy_id === tenancy.id && d.method === 'portal')

  async function send() {
    if (!body.trim()) return
    setBusy(true)
    try {
      await rpc('send_portal_message', { p_tenancy: tenancy!.id, p_body: body.trim() })
      setBody('')
      refresh()
    } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1fr_1.1fr]">
      <div className="space-y-4">
        <Card className="p-5">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold">Tenant portal link</h3>
            <Badge tone={tenancy.portal_enabled ? 'ok' : 'neutral'}>{tenancy.portal_enabled ? 'Active' : 'Disabled'}</Badge>
          </div>
          <p className="mt-1 text-sm text-muted">Send this private link to {tenancyTenants.map((t) => t.full_name).join(' and ') || 'your tenants'}. Anyone with the link can report repairs, upload photos, message you and receive documents, so share it only with them.</p>
          <div className="mt-3 flex gap-2">
            <code className="min-w-0 flex-1 truncate rounded-xl bg-surface-2 px-3 py-2.5 text-xs">{link}</code>
            <Button variant="secondary" icon="copy" onClick={() => navigator.clipboard.writeText(link).then(() => toast('Link copied'))}>Copy</Button>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button size="sm" variant="ghost" onClick={async () => { await rpc('set_portal_enabled', { p_tenancy: tenancy.id, p_enabled: !tenancy.portal_enabled }); refresh() }}>
              {tenancy.portal_enabled ? 'Disable portal' : 'Enable portal'}
            </Button>
            <Button size="sm" variant="ghost" onClick={async () => {
              if (!confirm('Replace the link? The current link will stop working immediately.')) return
              await rpc('rotate_portal_token', { p_tenancy: tenancy.id }); refresh(); toast('New link created')
            }}>Replace link</Button>
          </div>
        </Card>
        <Notice tone="info">Everything a tenant submits is sealed with the server time and shown in your timeline as “Submitted by tenant”. Tenants see a receipt with the fingerprint of each submission.</Notice>
        <Card className="p-5">
          <h3 className="font-semibold">Documents shared in the portal</h3>
          {shared.length === 0 ? <p className="mt-2 text-sm text-muted">None yet. Use “Give to tenant” on the Compliance or Files tabs.</p> : (
            <ul className="mt-3 space-y-2 text-sm">
              {shared.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span>{d.purpose}</span>
                  <span className="text-xs text-muted">
                    {d.acknowledged_at ? `Receipt confirmed ${formatDateTime(d.acknowledged_at)} by ${d.acknowledged_by}` : d.first_opened_at ? `First opened ${formatDateTime(d.first_opened_at)}` : `Available since ${formatDateTime(d.made_available_at)}, not yet opened`}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>
      <Card className="flex min-h-[420px] flex-col">
        <div className="border-b border-line px-5 py-3"><h3 className="font-semibold">Messages</h3><p className="text-xs text-muted">Every message is a sealed ledger entry.</p></div>
        <div className="flex-1 space-y-3 overflow-y-auto p-5">
          {thread.length === 0 && <p className="text-center text-sm text-muted">No messages yet.</p>}
          {thread.map((m) => (
            <div key={m.id} className={`flex ${m.sender === 'member' ? 'justify-end' : ''}`}>
              <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${m.sender === 'member' ? 'bg-brand text-brand-ink' : 'bg-surface-2'}`}>
                <p className="whitespace-pre-wrap">{m.body}</p>
                <p className="mt-1 text-[11px] opacity-70">{m.sender_label} · {formatDateTime(m.created_at)}</p>
              </div>
            </div>
          ))}
        </div>
        <div className="flex gap-2 border-t border-line p-3">
          <Textarea aria-label="Message" rows={2} value={body} onChange={(e) => setBody(e.target.value)} placeholder="Write to your tenant…" maxLength={5000} className="flex-1" />
          <Button onClick={send} loading={busy} disabled={!body.trim()} aria-label="Send"><Icon name="send" className="size-4" /></Button>
        </div>
      </Card>
    </div>
  )
}
