import { Card, EmptyState, ErrorState, LoadingBlock } from '../../components/ui'
import { useAccessLog } from '../../lib/data'
import { formatDateTime } from '../../lib/dates'
import { useProp } from './context'

const ACTION: Record<string, string> = {
  view_document: 'Viewed a file', download_document: 'Downloaded an original', export_bundle: 'Exported a bundle',
  portal_view: 'Opened the tenant portal', verify_bundle: 'Checked a bundle on the public verifier', view_delivery: 'Opened a shared document',
}

export function AccessTab() {
  const { property, documents } = useProp()
  const { data, isLoading, error, refetch } = useAccessLog(property.id)
  const names = new Map(documents.map((d) => [d.id, d.original_filename]))
  if (isLoading) return <LoadingBlock />
  if (error) return <ErrorState error={error} onRetry={() => refetch()} />
  if (!data?.length) return <EmptyState icon="eye" title="No access recorded yet">Every view, download, export and portal visit is listed here.</EmptyState>
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Who looked at or exported this property’s records. Entries cannot be edited or removed. Portal visits are grouped in 10-minute windows.</p>
      <Card className="divide-y divide-line">
        {data.map((a) => (
          <div key={a.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-2.5 text-sm">
            <span className="w-40 shrink-0 text-xs text-muted">{formatDateTime(a.at)}</span>
            <span className="font-medium">{a.actor_label}</span>
            <span className="text-muted">{ACTION[a.action] ?? a.action}{a.target_id && names.get(a.target_id) ? `: ${names.get(a.target_id)}` : ''}</span>
          </div>
        ))}
      </Card>
    </div>
  )
}
