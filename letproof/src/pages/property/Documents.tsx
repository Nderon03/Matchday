import { useState } from 'react'
import { FilePicker } from '../../components/FilePicker'
import { Icon } from '../../components/icons'
import { Badge, Button, Card, Dialog, EmptyState, HashText, Select, useToast } from '../../components/ui'
import { formatDateTime } from '../../lib/dates'
import { formatBytes, openDocument } from '../../lib/upload'
import { DeliveryDialog } from './Compliance'
import { useProp } from './context'

const CATS = ['photo', 'video', 'certificate', 'tenancy_agreement', 'notice', 'correspondence', 'invoice', 'inventory', 'receipt', 'other']

export function DocumentsTab() {
  const { documents, deliveries, property, tenancy, refresh } = useProp()
  const toast = useToast()
  const [uploading, setUploading] = useState(false)
  const [category, setCategory] = useState('tenancy_agreement')
  const [busy, setBusy] = useState(false)
  const [sharing, setSharing] = useState<string | null>(null)
  const [filter, setFilter] = useState('all')
  const list = documents.filter((d) => filter === 'all' || d.category === filter)

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <Button icon="upload" onClick={() => setUploading(true)}>Upload files</Button>
        <Button variant="secondary" icon="send" onClick={() => setSharing('')} disabled={!tenancy}>Give a document to the tenant</Button>
        <Select aria-label="Filter by type" value={filter} onChange={(e) => setFilter(e.target.value)} className="h-10 w-auto text-sm">
          <option value="all">All files</option>{CATS.map((c) => <option key={c} value={c}>{c.replace('_', ' ')}</option>)}
        </Select>
      </div>
      {list.length === 0 ? (
        <EmptyState icon="files" title="No files yet">Upload the tenancy agreement, certificates, inventories, photos and correspondence. Each original is fingerprinted and sealed.</EmptyState>
      ) : (
        <Card className="divide-y divide-line">
          {list.map((d) => {
            const dels = deliveries.filter((x) => x.document_id === d.id)
            return (
              <div key={d.id} className="flex flex-wrap items-center gap-3 px-4 py-3">
                <div className="grid size-9 place-items-center rounded-xl bg-surface-2 text-muted"><Icon name={d.mime_type.startsWith('image/') ? 'camera' : 'file'} className="size-4" /></div>
                <div className="min-w-0 flex-1">
                  <button className="max-w-full truncate text-left text-sm font-medium hover:underline" onClick={() => openDocument(d.id).catch((e) => toast(e.message, 'bad'))}>{d.original_filename}</button>
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                    <span className="capitalize">{d.category.replace('_', ' ')}</span><span>{formatBytes(d.size_bytes)}</span>
                    <span>{d.uploaded_by_type === 'tenant' ? `from ${d.uploaded_by_tenant_label}` : 'uploaded'} {formatDateTime(d.uploaded_at)}</span>
                    <HashText hash={d.server_sha256} />
                  </div>
                  {dels.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1.5">
                      {dels.map((x) => <Badge key={x.id} tone={x.acknowledged_at ? 'ok' : x.first_opened_at ? 'info' : 'neutral'} icon="send">
                        {x.purpose}: {x.method === 'portal' ? (x.acknowledged_at ? 'receipt confirmed' : x.first_opened_at ? 'opened' : 'in portal') : `by ${x.method}`}
                      </Badge>)}
                    </div>
                  )}
                </div>
                <div className="flex gap-1">
                  <Button size="sm" variant="ghost" icon="download" aria-label="Download original" onClick={() => openDocument(d.id, true).catch((e) => toast(e.message, 'bad'))} />
                  {tenancy && <Button size="sm" variant="ghost" icon="send" aria-label="Give to tenant" onClick={() => setSharing(d.id)} />}
                </div>
              </div>
            )
          })}
        </Card>
      )}
      <Dialog open={uploading} onClose={() => setUploading(false)} title="Upload files" description="Each file is sealed as a ledger entry when its upload is verified."
        footer={<Button onClick={() => { setUploading(false); refresh() }} disabled={busy}>Done</Button>}>
        <div className="space-y-4">
          <Select label="Type of file" value={category} onChange={(e) => setCategory(e.target.value)}>
            {CATS.map((c) => <option key={c} value={c}>{c.replace('_', ' ')}</option>)}
          </Select>
          <FilePicker key={category} target={{ propertyId: property.id, tenancyId: tenancy?.id ?? null, category }} onChange={(_d, b) => setBusy(b)} />
        </div>
      </Dialog>
      {sharing !== null && <DeliveryDialog open onClose={() => setSharing(null)} preset={{ documentId: sharing || null }} />}
    </div>
  )
}
