import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { useParams } from 'react-router'
import { FilePicker } from '../components/FilePicker'
import { Icon, Logo } from '../components/icons'
import { Badge, Button, Card, ErrorState, HashText, Input, LoadingBlock, Notice, Select, Tabs, Textarea, useToast } from '../components/ui'
import { formatDateTime } from '../lib/dates'
import { api, rpc } from '../lib/supabase'
import type { DocumentRow } from '../lib/types'

type PortalData = {
  tenancy: { id: string; start_date: string; end_date: string | null; status: string }
  property: { line1: string; town: string; postcode: string }
  landlord: string
  tenants: string[]
  repairs: { id: string; title: string; description: string; location: string; priority: string; status: string; reported_by: string; reported_at: string; acknowledged_at: string | null; completed_at: string | null; updates: { at: string; title: string; body: string; seq: number; hash: string }[] }[]
  deliveries: { id: string; purpose: string; filename: string; sha256: string; size: number; made_available_at: string; first_opened_at: string | null; acknowledged_at: string | null; acknowledged_by: string | null }[]
  messages: { id: string; sender: 'tenant' | 'member'; sender_label: string; body: string; created_at: string }[]
  receipts: { seq: number; hash: string; title: string; recorded_at: string; kind: string }[]
}

type Receipt = { seq: number; hash: string; recorded_at: string; what: string }

export default function Portal() {
  const { token = '' } = useParams()
  const toast = useToast()
  const { data, isLoading, error, refetch } = useQuery({ queryKey: ['portal', token], queryFn: () => rpc<PortalData>('portal_get', { p_token: token }), retry: false })
  const [name, setName] = useState('')
  const [tab, setTab] = useState<'report' | 'repairs' | 'documents' | 'messages' | 'receipts'>('report')
  const [receipt, setReceipt] = useState<Receipt | null>(null)

  useEffect(() => {
    try {
      const saved = localStorage.getItem(`letproof.portal.${token}`)
      if (saved) setName(saved)
    } catch { /* storage unavailable */ }
  }, [token])
  useEffect(() => {
    if (data && !name && data.tenants.length === 1) setName(data.tenants[0])
  }, [data, name])
  const remember = (n: string) => {
    setName(n)
    try { localStorage.setItem(`letproof.portal.${token}`, n) } catch { /* ignore */ }
  }

  if (isLoading) return <Shell><LoadingBlock rows={4} /></Shell>
  if (error || !data) return <Shell><ErrorState error={error ?? new Error('Not found')} /></Shell>

  const unread = data.deliveries.filter((d) => !d.acknowledged_at).length
  return (
    <Shell>
      <div className="animate-rise">
        <p className="text-sm text-muted">Tenant portal · managed by {data.landlord}</p>
        <h1 className="mt-1 font-display text-3xl font-semibold tracking-tight">{data.property.line1}</h1>
        <p className="text-sm text-muted">{data.property.town} {data.property.postcode}</p>
      </div>

      <Card className="mt-5 p-4">
        <Select label="Who is using the portal?" value={name} onChange={(e) => remember(e.target.value)} hint="Your reports and messages are recorded under your name.">
          <option value="">Choose your name</option>
          {data.tenants.map((t) => <option key={t}>{t}</option>)}
        </Select>
      </Card>

      {receipt && (
        <div className="mt-4"><Notice tone="ok" title={`Received and sealed as entry #${receipt.seq}`}>
          {receipt.what} recorded at {formatDateTime(receipt.recorded_at)}. Your receipt fingerprint: <HashText hash={receipt.hash} />. Your landlord cannot alter or back-date this entry.
        </Notice></div>
      )}

      <div className="mt-5">
        <Tabs value={tab} onChange={setTab} items={[
          { value: 'report', label: 'Report a repair' },
          { value: 'repairs', label: 'My repairs', count: data.repairs.filter((r) => !['completed', 'closed'].includes(r.status)).length },
          { value: 'documents', label: 'Documents', count: unread },
          { value: 'messages', label: 'Messages' },
          { value: 'receipts', label: 'Receipts' },
        ]} />
      </div>
      <div className="mt-4 animate-rise" key={tab}>
        {tab === 'report' && <ReportRepair token={token} name={name} onDone={(r) => { setReceipt(r); refetch(); setTab('repairs') }} />}
        {tab === 'repairs' && (
          data.repairs.length === 0 ? <Card className="p-5 text-sm text-muted">No repairs reported yet.</Card> : (
            <div className="space-y-3">{data.repairs.map((r) => (
              <Card key={r.id} className="p-4">
                <div className="flex flex-wrap items-center gap-2"><h3 className="font-medium">{r.title}</h3><Badge tone={r.status === 'completed' || r.status === 'closed' ? 'ok' : 'info'}>{r.status.replace('_', ' ')}</Badge></div>
                <p className="text-xs text-muted">Reported {formatDateTime(r.reported_at)}{r.location ? ` · ${r.location}` : ''}</p>
                <ol className="mt-3 space-y-2 border-l-2 border-line pl-3">
                  {r.updates.map((u) => (
                    <li key={u.seq} className="text-sm"><p className="text-xs text-muted">{formatDateTime(u.at)} · #{u.seq}</p><p>{u.title}</p>{u.body && <p className="text-muted">{u.body}</p>}</li>
                  ))}
                </ol>
              </Card>
            ))}</div>
          )
        )}
        {tab === 'documents' && <Documents token={token} name={name} data={data} onChange={() => refetch()} toast={toast} />}
        {tab === 'messages' && <Messages token={token} name={name} data={data} onSent={(r) => { setReceipt(r); refetch() }} />}
        {tab === 'receipts' && (
          <Card className="divide-y divide-line">
            {data.receipts.length === 0 && <p className="p-4 text-sm text-muted">Nothing submitted yet.</p>}
            {data.receipts.map((r) => (
              <div key={r.seq} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-3 text-sm">
                <span className="font-mono text-xs text-muted">#{r.seq}</span><span className="flex-1">{r.title}</span>
                <span className="text-xs text-muted">{formatDateTime(r.recorded_at)}</span><HashText hash={r.hash} />
              </div>
            ))}
          </Card>
        )}
      </div>
    </Shell>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto min-h-dvh max-w-2xl px-4 pb-16 pt-5">
      <div className="mb-6 flex items-center justify-between"><Logo /><span className="flex items-center gap-1 text-xs text-muted"><Icon name="lock" className="size-3.5" />Private link</span></div>
      {children}
      <p className="mt-10 text-center text-xs text-muted">Everything you submit here is time-stamped by the server and sealed, so neither you nor your landlord can change it later. For emergencies (gas leak, flooding, no heating in winter) also phone your landlord or the relevant emergency service. Gas emergency: 0800 111 999.</p>
    </div>
  )
}

function ReportRepair({ token, name, onDone }: { token: string; name: string; onDone: (r: Receipt) => void }) {
  const [f, setF] = useState({ title: '', description: '', location: '', priority: 'routine' })
  const [docs, setDocs] = useState<DocumentRow[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [k, setK] = useState(0)
  if (!name) return <Notice tone="info">Choose your name above to report a repair.</Notice>
  async function submit() {
    setError(null)
    if (!f.title.trim()) return setError('Describe the problem in a few words')
    setBusy(true)
    try {
      const r = await rpc<{ seq: number; hash: string; recorded_at: string }>('portal_report_repair', { p_token: token, p_name: name, p_title: f.title.trim(), p_description: f.description, p_location: f.location, p_priority: f.priority, p_docs: docs.map((d) => d.id) })
      setF({ title: '', description: '', location: '', priority: 'routine' })
      setDocs([]); setK((x) => x + 1)
      onDone({ ...r, what: 'Your repair report' })
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <Card className="space-y-4 p-5">
      <Input label="What is the problem?" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={140} placeholder="e.g. Boiler not producing hot water" />
      <div className="grid gap-4 sm:grid-cols-2">
        <Input label="Where?" value={f.location} onChange={(e) => setF({ ...f, location: e.target.value })} maxLength={120} placeholder="Room or area" />
        <Select label="How urgent?" value={f.priority} onChange={(e) => setF({ ...f, priority: e.target.value })}>
          <option value="routine">Routine</option><option value="urgent">Urgent: affecting daily life</option><option value="emergency">Emergency: risk to safety</option>
        </Select>
      </div>
      <Textarea label="Details" value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} maxLength={5000} placeholder="When it started, what you have noticed, access times…" />
      <FilePicker key={k} target={{ portalToken: token, tenantName: name, category: 'photo' }} label="Add photos or video" capture onChange={(d, b) => { setDocs(d); setUploading(b) }} />
      {error && <Notice tone="bad">{error}</Notice>}
      <Button size="lg" className="w-full sm:w-auto" onClick={submit} loading={busy} disabled={uploading}>Send report</Button>
    </Card>
  )
}

function Documents({ token, name, data, onChange, toast }: { token: string; name: string; data: PortalData; onChange: () => void; toast: (t: string, tone?: 'ok' | 'bad' | 'info') => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  if (data.deliveries.length === 0) return <Card className="p-5 text-sm text-muted">No documents shared yet.</Card>
  return (
    <div className="space-y-3">
      {data.deliveries.map((d) => (
        <Card key={d.id} className="p-4">
          <div className="flex flex-wrap items-start gap-3">
            <div className="min-w-0 flex-1">
              <p className="font-medium">{d.purpose}</p>
              <p className="truncate text-xs text-muted">{d.filename} · shared {formatDateTime(d.made_available_at)}</p>
              <p className="mt-1 text-xs text-muted">Fingerprint <HashText hash={d.sha256} /></p>
              {d.acknowledged_at && <p className="mt-1 text-xs text-ok">You confirmed receipt on {formatDateTime(d.acknowledged_at)} ({d.acknowledged_by})</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" icon="download" loading={busy === `o${d.id}`} onClick={async () => {
                setBusy(`o${d.id}`)
                const w = window.open('about:blank', '_blank')
                try { const { url } = await api<{ url: string }>('portal-file', { portal_token: token, delivery_id: d.id }, { auth: false }); if (w) w.location.href = url; else location.href = url; onChange() } catch (e) { w?.close(); toast((e as Error).message, 'bad') } finally { setBusy(null) }
              }}>Open</Button>
              {!d.acknowledged_at && (
                <Button size="sm" disabled={!d.first_opened_at || !name} loading={busy === `a${d.id}`} onClick={async () => {
                  setBusy(`a${d.id}`)
                  try { await rpc('portal_acknowledge', { p_token: token, p_delivery: d.id, p_name: name }); toast('Receipt confirmed'); onChange() } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(null) }
                }}>I have received this</Button>
              )}
            </div>
          </div>
          {!d.acknowledged_at && !d.first_opened_at && <p className="mt-2 text-xs text-muted">Open the document first, then confirm you received it. Confirming does not mean you agree with its contents.</p>}
        </Card>
      ))}
    </div>
  )
}

function Messages({ token, name, data, onSent }: { token: string; name: string; data: PortalData; onSent: (r: Receipt) => void }) {
  const [body, setBody] = useState('')
  const [docs, setDocs] = useState<DocumentRow[]>([])
  const [uploading, setUploading] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [k, setK] = useState(0)
  return (
    <div className="space-y-3">
      <Card className="max-h-[50dvh] space-y-3 overflow-y-auto p-4">
        {data.messages.length === 0 && <p className="text-center text-sm text-muted">No messages yet.</p>}
        {data.messages.map((m) => (
          <div key={m.id} className={`flex ${m.sender === 'tenant' ? 'justify-end' : ''}`}>
            <div className={`max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm ${m.sender === 'tenant' ? 'bg-brand text-brand-ink' : 'bg-surface-2'}`}>
              <p className="whitespace-pre-wrap">{m.body}</p><p className="mt-1 text-[11px] opacity-70">{m.sender_label} · {formatDateTime(m.created_at)}</p>
            </div>
          </div>
        ))}
      </Card>
      {name ? (
        <Card className="space-y-3 p-4">
          <Textarea aria-label="Message" value={body} onChange={(e) => setBody(e.target.value)} rows={3} maxLength={5000} placeholder="Write to your landlord…" />
          <FilePicker key={k} target={{ portalToken: token, tenantName: name }} label="Attach" onChange={(d, b) => { setDocs(d); setUploading(b) }} />
          {error && <Notice tone="bad">{error}</Notice>}
          <Button loading={busy} disabled={!body.trim() || uploading} onClick={async () => {
            setBusy(true); setError(null)
            try {
              const r = await rpc<{ seq: number; hash: string; recorded_at: string }>('portal_send_message', { p_token: token, p_name: name, p_body: body.trim(), p_docs: docs.map((d) => d.id) })
              setBody(''); setDocs([]); setK((x) => x + 1)
              onSent({ ...r, what: 'Your message' })
            } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
          }}>Send</Button>
        </Card>
      ) : <Notice tone="info">Choose your name above to send a message.</Notice>}
    </div>
  )
}
