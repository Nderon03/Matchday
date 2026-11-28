import { Link } from 'react-router'
import { Icon } from '../components/icons'
import { Badge, Card, EmptyState, ErrorState, LoadingBlock, PageHeader } from '../components/ui'
import { RuleBadge } from '../components/rules'
import { useAttention, propertyLabel } from '../lib/data'
import { formatDate } from '../lib/dates'
import { useProfile } from '../lib/session'

export default function Dashboard() {
  const { data, isLoading, error, refetch } = useAttention()
  const { data: profile } = useProfile()
  const first = profile?.full_name?.split(' ')[0]

  return (
    <>
      <PageHeader
        title={first ? `Hello, ${first}` : 'Overview'}
        subtitle="What needs attention across your properties"
        actions={<Link to="/app/properties/new" className="inline-flex h-10 items-center gap-2 rounded-xl bg-brand px-4 text-sm font-medium text-brand-ink hover:bg-brand-hover"><Icon name="plus" className="size-4" />Add property</Link>}
      />
      {isLoading && <LoadingBlock rows={4} />}
      {error && <ErrorState error={error} onRetry={() => refetch()} />}
      {data && data.length === 0 && (
        <EmptyState icon="building" title="Add your first property"
          action={<Link to="/app/properties/new" className="inline-flex h-10 items-center rounded-xl bg-brand px-4 text-sm font-medium text-brand-ink">Add property</Link>}>
          Each property gets its own sealed evidence ledger. Add the tenancy next and Letproof will show which records and deliveries are due.
        </EmptyState>
      )}
      {data && data.length > 0 && (() => {
        const items = data.flatMap((d) => d.rules.filter((r) => ['overdue', 'missing', 'attention', 'due_soon'].includes(r.state)).map((r) => ({ ...r, property: d.property })))
        const order = { overdue: 0, missing: 1, attention: 2, due_soon: 3 } as Record<string, number>
        items.sort((a, b) => order[a.state] - order[b.state] || (a.dueOn ?? '9').localeCompare(b.dueOn ?? '9'))
        const repairs = data.flatMap((d) => d.openRepairs.map((r) => ({ ...r, property: d.property })))
        return (
          <div className="grid gap-6 lg:grid-cols-[1.5fr_1fr]">
            <section className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Needs attention</h2>
              {items.length === 0 ? (
                <Card className="flex items-center gap-3 p-5 text-sm"><Icon name="check" className="size-5 text-ok" /> Nothing overdue or due in the next 60 days.</Card>
              ) : (
                <Card className="divide-y divide-line">
                  {items.slice(0, 12).map((r, i) => (
                    <Link key={`${r.property.id}-${r.key}-${r.tenancyId}-${i}`} to={`/app/p/${r.property.id}/compliance`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2 animate-rise" style={{ animationDelay: `${i * 25}ms` }}>
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{r.title}</p>
                        <p className="truncate text-xs text-muted">{propertyLabel(r.property)} · {r.headline}</p>
                      </div>
                      <RuleBadge state={r.state} />
                    </Link>
                  ))}
                  {items.length > 12 && <p className="px-4 py-3 text-xs text-muted">and {items.length - 12} more on the property pages</p>}
                </Card>
              )}
              {repairs.length > 0 && (
                <>
                  <h2 className="pt-3 text-sm font-semibold uppercase tracking-wide text-muted">Open repairs</h2>
                  <Card className="divide-y divide-line">
                    {repairs.slice(0, 8).map((r) => (
                      <Link key={r.id} to={`/app/p/${r.property.id}/repairs`} className="flex items-center gap-3 px-4 py-3 hover:bg-surface-2">
                        <Icon name="wrench" className="size-4 text-muted" />
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{r.title}</p>
                          <p className="text-xs text-muted">{propertyLabel(r.property)} · reported {formatDate(r.reported_at)} by {r.reported_by === 'tenant' ? 'tenant' : 'you'}</p>
                        </div>
                        <Badge tone={r.priority === 'emergency' ? 'bad' : r.priority === 'urgent' ? 'warn' : 'neutral'}>{r.status.replace('_', ' ')}</Badge>
                      </Link>
                    ))}
                  </Card>
                </>
              )}
            </section>
            <section className="space-y-3">
              <h2 className="text-sm font-semibold uppercase tracking-wide text-muted">Properties</h2>
              {data.map(({ property: p, rules }, i) => {
                const bad = rules.filter((r) => r.state === 'overdue' || r.state === 'missing').length
                const soon = rules.filter((r) => r.state === 'due_soon' || r.state === 'attention').length
                return (
                  <Link key={p.id} to={`/app/p/${p.id}`} className="block animate-rise" style={{ animationDelay: `${i * 40}ms` }}>
                    <Card className="p-4 transition-shadow hover:shadow-md">
                      <div className="flex items-start gap-3">
                        <div className="grid size-10 place-items-center rounded-xl bg-brand-soft text-brand"><Icon name="building" /></div>
                        <div className="min-w-0 flex-1">
                          <p className="truncate font-semibold">{propertyLabel(p)}</p>
                          <p className="text-xs text-muted">{p.postcode} · {p.ledger_head_seq} sealed entries</p>
                          <div className="mt-2 flex flex-wrap gap-1.5">
                            {bad > 0 && <Badge tone="bad">{bad} to record</Badge>}
                            {soon > 0 && <Badge tone="warn">{soon} to check</Badge>}
                            {bad + soon === 0 && <Badge tone="ok" icon="check">Up to date</Badge>}
                          </div>
                        </div>
                        <Icon name="chevron" className="size-4 text-muted" />
                      </div>
                    </Card>
                  </Link>
                )
              })}
            </section>
          </div>
        )
      })()}
    </>
  )
}
