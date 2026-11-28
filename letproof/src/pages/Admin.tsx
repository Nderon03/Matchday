import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { Navigate } from 'react-router'
import { Badge, Button, Card, Dialog, ErrorState, Input, LoadingBlock, PageHeader, Select, useToast } from '../components/ui'
import { formatDateTime } from '../lib/dates'
import { useProfile } from '../lib/session'
import { api, rpc } from '../lib/supabase'
import { formatBytes } from '../lib/upload'

type Stats = {
  users: number; signups_7d: number; signups_30d: number; workspaces_by_plan: Record<string, number>; active_subscriptions: number
  properties: number; tenancies_active: number; events: number; events_7d: number; documents: number; storage_bytes: number; bundles: number
  open_repairs: number; anchors: { confirmed: number; pending: number; failed: number; last: string | null }; unanchored_events: number; stripe_events_7d: number
}
type Row = { id: string; name: string; plan: string; property_quota: number; bundle_credits: number; subscription_status: string | null; comped: boolean; created_at: string; owner_email: string | null; last_sign_in_at: string | null; properties: number; events: number }

function Tile({ label, value, sub }: { label: string; value: string | number; sub?: string }) {
  return <Card className="p-4"><p className="text-xs text-muted">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>{sub && <p className="text-xs text-muted">{sub}</p>}</Card>
}

export default function Admin() {
  const { data: profile, isLoading: pl } = useProfile()
  const toast = useToast()
  const [search, setSearch] = useState('')
  const [editing, setEditing] = useState<Row | null>(null)
  const [anchoring, setAnchoring] = useState(false)
  const stats = useQuery({ queryKey: ['admin-stats'], enabled: !!profile?.is_admin, queryFn: () => rpc<Stats>('admin_stats'), refetchInterval: 60000 })
  const list = useQuery({ queryKey: ['admin-ws', search], enabled: !!profile?.is_admin, queryFn: () => rpc<Row[]>('admin_list_workspaces', { p_search: search, p_limit: 100 }) })

  if (pl) return <LoadingBlock />
  if (!profile?.is_admin) return <Navigate to="/app" replace />
  const s = stats.data

  return (
    <>
      <PageHeader title="Admin" subtitle="Live figures from the database. Nothing here is estimated."
        actions={<Button variant="secondary" icon="anchor" loading={anchoring} onClick={async () => {
          setAnchoring(true)
          try { const r = await api<{ anchored: { anchored: number; error?: string } }>('anchor-now', {}); toast(r.anchored.error ?? `Anchored ${r.anchored.anchored} entries`, r.anchored.error ? 'bad' : 'ok'); stats.refetch() } catch (e) { toast((e as Error).message, 'bad') } finally { setAnchoring(false) }
        }}>Run anchoring now</Button>} />
      {stats.error && <ErrorState error={stats.error} onRetry={() => stats.refetch()} />}
      {!s ? <LoadingBlock rows={2} /> : (
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <Tile label="Users" value={s.users} sub={`${s.signups_7d} this week · ${s.signups_30d} in 30 days`} />
          <Tile label="Paying subscriptions" value={s.active_subscriptions} sub={Object.entries(s.workspaces_by_plan).map(([k, v]) => `${k} ${v}`).join(' · ')} />
          <Tile label="Active properties" value={s.properties} sub={`${s.tenancies_active} active tenancies`} />
          <Tile label="Sealed entries" value={s.events.toLocaleString('en-GB')} sub={`${s.events_7d} this week`} />
          <Tile label="Files" value={s.documents} sub={formatBytes(s.storage_bytes)} />
          <Tile label="Bundles exported" value={s.bundles} />
          <Tile label="Anchoring" value={`${s.unanchored_events} waiting`} sub={`${s.anchors.confirmed} confirmed · ${s.anchors.pending} pending · ${s.anchors.failed} failed${s.anchors.last ? ` · last ${formatDateTime(s.anchors.last)}` : ''}`} />
          <Tile label="Open repairs" value={s.open_repairs} sub={`${s.stripe_events_7d} Stripe events this week`} />
        </div>
      )}
      <div className="mt-8">
        <div className="mb-3 flex flex-wrap items-center gap-2">
          <h2 className="font-semibold">Accounts</h2>
          <Input aria-label="Search" placeholder="Search email or name" value={search} onChange={(e) => setSearch(e.target.value)} className="ml-auto h-10 max-w-xs" />
        </div>
        {list.isLoading ? <LoadingBlock /> : list.error ? <ErrorState error={list.error} /> : (
          <Card className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-sm">
              <thead className="text-left text-xs text-muted"><tr className="border-b border-line">
                <th className="px-4 py-2.5 font-medium">Owner</th><th className="px-4 py-2.5 font-medium">Plan</th><th className="px-4 py-2.5 font-medium">Properties</th>
                <th className="px-4 py-2.5 font-medium">Entries</th><th className="px-4 py-2.5 font-medium">Joined</th><th className="px-4 py-2.5 font-medium">Last sign-in</th><th />
              </tr></thead>
              <tbody className="divide-y divide-line">
                {list.data!.map((r) => (
                  <tr key={r.id}>
                    <td className="px-4 py-2.5"><p className="font-medium">{r.owner_email ?? '(deleted user)'}</p><p className="text-xs text-muted">{r.name}</p></td>
                    <td className="px-4 py-2.5"><Badge tone={r.plan === 'free' ? 'neutral' : 'brand'}>{r.comped ? `${r.plan} (comp)` : r.plan}</Badge>{r.subscription_status && <span className="ml-1 text-xs text-muted">{r.subscription_status}</span>}</td>
                    <td className="px-4 py-2.5 tabular-nums">{r.properties}/{r.property_quota}</td>
                    <td className="px-4 py-2.5 tabular-nums">{r.events}</td>
                    <td className="px-4 py-2.5 text-xs">{formatDateTime(r.created_at)}</td>
                    <td className="px-4 py-2.5 text-xs">{formatDateTime(r.last_sign_in_at)}</td>
                    <td className="px-2"><Button size="sm" variant="ghost" onClick={() => setEditing(r)}>Edit</Button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </Card>
        )}
      </div>
      {editing && <EditWorkspace row={editing} onClose={() => { setEditing(null); list.refetch(); stats.refetch() }} />}
    </>
  )
}

function EditWorkspace({ row, onClose }: { row: Row; onClose: () => void }) {
  const toast = useToast()
  const [plan, setPlan] = useState(row.plan)
  const [quota, setQuota] = useState(row.property_quota)
  const [credits, setCredits] = useState(row.bundle_credits)
  const [comped, setComped] = useState(row.comped)
  const [busy, setBusy] = useState(false)
  return (
    <Dialog open onClose={onClose} title={`Edit ${row.owner_email ?? row.name}`} description="Changes here override billing until Stripe next updates this account (unless complimentary is on)."
      footer={<><Button variant="ghost" onClick={onClose}>Cancel</Button><Button loading={busy} onClick={async () => {
        setBusy(true)
        try { await rpc('admin_update_workspace', { p_workspace: row.id, p_plan: plan, p_quota: quota, p_credits: credits, p_comped: comped }); toast('Account updated'); onClose() } catch (e) { toast((e as Error).message, 'bad') } finally { setBusy(false) }
      }}>Save</Button></>}>
      <div className="grid gap-4 sm:grid-cols-2">
        <Select label="Plan" value={plan} onChange={(e) => setPlan(e.target.value)}><option value="free">Free</option><option value="landlord">Landlord</option><option value="portfolio">Portfolio</option><option value="agent">Agent</option></Select>
        <Input label="Property quota" type="number" min={0} value={quota} onChange={(e) => setQuota(Number(e.target.value))} />
        <Input label="Bundle passes" type="number" min={0} value={credits} onChange={(e) => setCredits(Number(e.target.value))} />
        <Select label="Complimentary" value={comped ? 'yes' : 'no'} onChange={(e) => setComped(e.target.value === 'yes')}><option value="no">No</option><option value="yes">Yes: ignore billing changes</option></Select>
      </div>
    </Dialog>
  )
}
