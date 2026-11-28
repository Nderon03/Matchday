import { useEffect, useMemo, useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router'
import { Icon } from '../components/icons'
import { Badge, Button, ErrorState, LoadingBlock, PageHeader, Select, Tabs, useToast } from '../components/ui'
import { propertyLabel, usePropertyData, useRefreshProperty } from '../lib/data'
import { formatDate } from '../lib/dates'
import { rpc } from '../lib/supabase'
import { PropertyCtx, type PropertyContext } from './property/context'
import { TimelineTab } from './property/Timeline'
import { ComplianceTab } from './property/Compliance'
import { RentTab } from './property/Rent'
import { RepairsTab } from './property/Repairs'
import { DocumentsTab } from './property/Documents'
import { PortalTab } from './property/PortalAdmin'
import { BundlesTab } from './property/Bundles'
import { AccessTab } from './property/Access'
import { PropertySettingsTab } from './property/PropertySettings'

const TABS = ['timeline', 'compliance', 'rent', 'repairs', 'documents', 'portal', 'bundles', 'access', 'settings'] as const
type Tab = (typeof TABS)[number]

export default function PropertyPage() {
  const { propertyId = '', tab: tabParam } = useParams()
  const nav = useNavigate()
  const toast = useToast()
  const tab: Tab = (TABS as readonly string[]).includes(tabParam ?? '') ? (tabParam as Tab) : 'timeline'
  const { data, isLoading, error, refetch } = usePropertyData(propertyId)
  const refresh = useRefreshProperty(propertyId)
  const [tenancyId, setTenancyId] = useState<string | null>(null)
  const [verifying, setVerifying] = useState(false)
  const [verified, setVerified] = useState<{ ok: boolean; events: number; problem?: string } | null>(null)

  useEffect(() => {
    if (data && (tenancyId === null || !data.tenancies.some((t) => t.id === tenancyId))) {
      const current = data.tenancies.find((t) => t.status === 'active') ?? data.tenancies.find((t) => t.status === 'upcoming') ?? data.tenancies[0]
      setTenancyId(current?.id ?? null)
    }
  }, [data, tenancyId])

  const ctx = useMemo<PropertyContext | null>(() => {
    if (!data) return null
    const tenancy = data.tenancies.find((t) => t.id === tenancyId) ?? null
    return { ...data, tenancy, tenancyTenants: data.tenants.filter((t) => t.tenancy_id === tenancy?.id), refresh }
  }, [data, tenancyId, refresh])

  if (isLoading) return <LoadingBlock rows={5} />
  if (error || !ctx) return <ErrorState error={error ?? new Error('Property not found')} onRetry={() => refetch()} />
  const p = ctx.property
  const due = ctx.rules.filter((r) => ['overdue', 'missing'].includes(r.state)).length
  const openRepairs = ctx.repairs.filter((r) => r.tenancy_id === tenancyId && !['completed', 'closed'].includes(r.status)).length
  const anchored = ctx.proofs.length

  async function verify() {
    setVerifying(true)
    try {
      const r = await rpc<{ ok: boolean; events: number; problem?: string }>('verify_ledger', { p_property: p.id })
      setVerified(r)
      toast(r.ok ? `All ${r.events} entries verified` : `Problem found: ${r.problem}`, r.ok ? 'ok' : 'bad')
    } catch (e) {
      toast((e as Error).message, 'bad')
    } finally {
      setVerifying(false)
    }
  }

  return (
    <PropertyCtx.Provider value={ctx}>
      <PageHeader
        back={<Link to="/app" className="mb-3 inline-flex items-center gap-1 text-sm text-muted hover:text-ink"><Icon name="back" className="size-4" />Overview</Link>}
        title={propertyLabel(p)}
        subtitle={<span className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span>{p.address_line1}{p.address_line2 ? `, ${p.address_line2}` : ''}, {p.town} {p.postcode}</span>
          {p.archived_at && <Badge tone="neutral" icon="archive">Archived</Badge>}
        </span>}
        actions={
          <div className="flex items-center gap-2">
            <Button variant="secondary" size="sm" icon="shield" loading={verifying} onClick={verify}>Verify ledger</Button>
          </div>
        }
      />

      <div className="mb-5 grid gap-3 sm:grid-cols-[1fr_auto] sm:items-center">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <Badge tone={verified ? (verified.ok ? 'ok' : 'bad') : 'brand'} icon="lock">{p.ledger_head_seq} sealed entr{p.ledger_head_seq === 1 ? 'y' : 'ies'}{verified?.ok ? ' · verified' : ''}</Badge>
          <Badge tone={anchored >= p.ledger_head_seq ? 'ok' : 'info'} icon="anchor">{anchored} of {p.ledger_head_seq} anchored</Badge>
          {due > 0 && <Badge tone="bad">{due} compliance item{due === 1 ? '' : 's'} not recorded</Badge>}
          {openRepairs > 0 && <Badge tone="warn">{openRepairs} open repair{openRepairs === 1 ? '' : 's'}</Badge>}
        </div>
        {ctx.tenancies.length > 0 && (
          <Select aria-label="Tenancy" value={tenancyId ?? ''} onChange={(e) => setTenancyId(e.target.value)} className="h-10 min-w-64 text-sm">
            {ctx.tenancies.map((t) => {
              const names = ctx.tenants.filter((x) => x.tenancy_id === t.id).map((x) => x.full_name).join(', ')
              return <option key={t.id} value={t.id}>{names || 'Tenancy'} · from {formatDate(t.start_date)}{t.status === 'ended' ? ' (ended)' : ''}</option>
            })}
          </Select>
        )}
      </div>

      <Tabs value={tab} onChange={(v) => nav(`/app/p/${p.id}/${v}`)} items={[
        { value: 'timeline', label: 'Timeline' },
        { value: 'compliance', label: 'Compliance', count: due },
        { value: 'rent', label: 'Rent' },
        { value: 'repairs', label: 'Repairs', count: openRepairs },
        { value: 'documents', label: 'Files', count: ctx.documents.length },
        { value: 'portal', label: 'Tenant portal' },
        { value: 'bundles', label: 'Bundles' },
        { value: 'access', label: 'Access log' },
        { value: 'settings', label: 'Property' },
      ]} />

      <div className="mt-5" key={tab}>
        <div className="animate-rise">
          {tab === 'timeline' && <TimelineTab />}
          {tab === 'compliance' && <ComplianceTab />}
          {tab === 'rent' && <RentTab />}
          {tab === 'repairs' && <RepairsTab />}
          {tab === 'documents' && <DocumentsTab />}
          {tab === 'portal' && <PortalTab />}
          {tab === 'bundles' && <BundlesTab />}
          {tab === 'access' && <AccessTab />}
          {tab === 'settings' && <PropertySettingsTab />}
        </div>
      </div>
    </PropertyCtx.Provider>
  )
}
