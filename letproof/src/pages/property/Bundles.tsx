import { useQueryClient } from '@tanstack/react-query'
import { useMemo, useState } from 'react'
import { Link } from 'react-router'
import { Icon } from '../../components/icons'
import { Badge, Button, Card, EmptyState, Notice, Spinner, useToast } from '../../components/ui'
import type { AnchorBatch } from '../../lib/data'
import { formatDateTime, todayISO } from '../../lib/dates'
import { analyse, PURPOSE_DESCRIPTION, PURPOSE_LABEL, selectEvents } from '../../lib/gaps'
import { arrears } from '../../lib/rent'
import { useServerConfig, useWorkspace } from '../../lib/session'
import { api, rpc, supabase } from '../../lib/supabase'
import type { Bundle, BundlePurpose } from '../../lib/types'
import { useProp } from './context'

export function BundlesTab() {
  const ctx = useProp()
  const { tenancy, events, bundles, property, refresh } = ctx
  const { data: ws } = useWorkspace()
  const { data: cfg } = useServerConfig()
  const qc = useQueryClient()
  const toast = useToast()
  const [purpose, setPurpose] = useState<BundlePurpose>('deposit_dispute')
  const [working, setWorking] = useState<string | null>(null)

  const selected = useMemo(() => (tenancy ? selectEvents(events, purpose, tenancy.id) : []), [events, purpose, tenancy])
  const findings = useMemo(() => {
    if (!tenancy) return []
    const asOf = tenancy.end_date && tenancy.end_date < todayISO() ? tenancy.end_date : todayISO()
    return analyse({
      purpose, tenancy, events: selected, documents: ctx.documents, rules: ctx.rules, repairs: ctx.repairs, deliveries: ctx.deliveries,
      arrears: arrears(tenancy, ctx.rentChanges.filter((c) => c.tenancy_id === tenancy.id), ctx.payments.filter((p) => p.tenancy_id === tenancy.id), asOf), today: todayISO(),
    })
  }, [purpose, tenancy, selected, ctx])

  if (!tenancy) return <EmptyState icon="layers" title="No tenancy yet">Bundles are built per tenancy.</EmptyState>
  const w = ws?.workspace
  const entitled = !!w && (w.plan !== 'free' || w.comped || w.bundle_credits > 0)

  async function build(existing?: Bundle) {
    setWorking(existing?.id ?? 'new')
    try {
      let bundle = existing
      if (!bundle) bundle = await rpc<Bundle>('register_bundle', { p_property: property.id, p_tenancy: tenancy!.id, p_purpose: purpose, p_event_ids: selected.map((e) => e.id) })
      const batchIds = [...new Set(ctx.proofs.filter((p) => bundle!.event_ids.includes(p.event_id)).map((p) => p.batch_id))]
      const anchors = batchIds.length
        ? ((await supabase.from('anchor_batches').select('id, merkle_root, leaf_count, created_at, status, bitcoin_block_height, calendars, ots_proof').in('id', batchIds)).data ?? []) as AnchorBatch[]
        : []
      const { downloadBlob, generateBundle } = await import('../../lib/bundle/generate')
      const r = await generateBundle({ data: ctx, tenancy: tenancy!, bundle, anchors, verifyBase: location.origin, onProgress: setWorking })
      if (!bundle.manifest_sha256) await rpc('set_bundle_manifest', { p_bundle: bundle.id, p_sha256: r.manifestHash })
      downloadBlob(r.pdf, `letproof-${bundle.code}-${bundle.purpose}.pdf`, 'application/pdf')
      downloadBlob(r.manifestJson, `letproof-manifest-${bundle.code}.json`, 'application/json')
      toast(`Bundle ${bundle.code} downloaded`)
      qc.invalidateQueries({ queryKey: ['workspace'] })
      refresh()
    } catch (e) {
      toast((e as Error).message, 'bad')
    } finally {
      setWorking(null)
    }
  }

  async function buyPass() {
    try {
      const { url } = await api<{ url: string }>('billing-checkout', { kind: 'bundle_pass' })
      location.href = url
    } catch (e) { toast((e as Error).message, 'bad') }
  }

  return (
    <div className="grid gap-5 lg:grid-cols-[1.2fr_1fr]">
      <div className="space-y-4">
        <Card className="p-5">
          <h3 className="font-semibold">Build an evidence bundle</h3>
          <div className="mt-3 grid gap-2 sm:grid-cols-2">
            {(Object.keys(PURPOSE_LABEL) as BundlePurpose[]).map((k) => (
              <button key={k} onClick={() => setPurpose(k)} className={`rounded-xl border p-3 text-left transition-colors ${purpose === k ? 'border-brand bg-brand-soft' : 'border-line hover:bg-surface-2'}`}>
                <p className="text-sm font-medium">{PURPOSE_LABEL[k]}</p>
                <p className="mt-0.5 text-xs text-muted">{PURPOSE_DESCRIPTION[k]}</p>
              </button>
            ))}
          </div>
          <p className="mt-4 text-sm">Includes <strong>{selected.length}</strong> sealed entries and <strong>{new Set(selected.flatMap((e) => e.document_ids)).size}</strong> exhibits, plus an integrity statement, evidence register, findings{purpose === 'possession' || purpose === 'full_record' ? ', rent schedule' : ''} and a verification code.</p>
          <div className="mt-4">
            {entitled ? (
              <Button size="lg" icon="download" loading={working === 'new'} onClick={() => build()} disabled={!!working || selected.length === 0}>
                Export bundle{w && w.plan === 'free' && !w.comped ? ' (uses 1 bundle pass)' : ''}
              </Button>
            ) : (
              <div className="space-y-3">
                <Notice tone="info" title="Exporting needs a bundle pass or a paid plan">The findings preview is free. Recording, sealing, anchoring and the tenant portal stay free on one property.</Notice>
                {cfg?.billing ? (
                  <div className="flex flex-wrap gap-2">
                    {cfg.prices.bundle_pass && <Button onClick={buyPass}>Buy a bundle pass</Button>}
                    <Link to="/app/settings" className="inline-flex h-10 items-center rounded-xl border border-line px-4 text-sm font-medium hover:bg-surface-2">See plans</Link>
                  </div>
                ) : <p className="text-xs text-muted">Payments are not switched on for this deployment yet. An administrator can grant bundle passes from the admin dashboard.</p>}
              </div>
            )}
            {working && working !== 'new' && <p className="mt-2 flex items-center gap-2 text-xs text-muted"><Spinner className="size-3" />{working}</p>}
            {working === 'new' && <p className="mt-2 text-xs text-muted">Fetching originals and checking fingerprints…</p>}
          </div>
        </Card>

        <Card className="p-5">
          <h3 className="font-semibold">Findings preview</h3>
          <p className="text-xs text-muted">What is recorded and missing for a {PURPOSE_LABEL[purpose].toLowerCase()} bundle. Not legal advice.</p>
          {findings.length === 0 ? <p className="mt-3 flex items-center gap-2 text-sm"><Icon name="check" className="size-4 text-ok" />No gaps detected.</p> : (
            <ul className="mt-3 space-y-2.5">
              {findings.map((f, i) => (
                <li key={i} className="flex gap-2 text-sm">
                  <Badge tone={f.level === 'missing' ? 'bad' : f.level === 'check' ? 'warn' : 'info'}>{f.level === 'missing' ? 'Missing' : f.level === 'check' ? 'Check' : 'Note'}</Badge>
                  <div><p className="font-medium">{f.title}</p>{f.detail && <p className="text-xs text-muted">{f.detail}</p>}</div>
                </li>
              ))}
            </ul>
          )}
        </Card>
      </div>

      <div className="space-y-3">
        <h3 className="text-sm font-semibold uppercase tracking-wide text-muted">Exported bundles</h3>
        {bundles.filter((b) => b.tenancy_id === tenancy.id).length === 0 ? <Card className="p-4 text-sm text-muted">None yet.</Card> : bundles.filter((b) => b.tenancy_id === tenancy.id).map((b) => (
          <Card key={b.id} className="p-4">
            <div className="flex items-start justify-between gap-2">
              <div>
                <p className="font-medium">{PURPOSE_LABEL[b.purpose]}</p>
                <p className="text-xs text-muted">{formatDateTime(b.created_at)} · {b.event_ids.length} entries</p>
                <p className="mt-1 font-mono text-sm tracking-wider">{b.code}</p>
              </div>
              <Button size="sm" variant="secondary" icon="download" loading={working === b.id} disabled={!!working} onClick={() => build(b)}>Download</Button>
            </div>
            <Link to={`/verify/${b.code}`} target="_blank" className="mt-2 inline-flex items-center gap-1 text-xs text-brand hover:underline">Open public verification <Icon name="external" className="size-3" /></Link>
          </Card>
        ))}
        <p className="text-xs text-muted">Downloading again rebuilds the same bundle for free. Later anchoring confirmations are included.</p>
      </div>
    </div>
  )
}
