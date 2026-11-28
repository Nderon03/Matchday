import { useRef, useState } from 'react'
import { ACCEPT, formatBytes, uploadOriginal, type UploadTarget } from '../lib/upload'
import type { DocumentRow } from '../lib/types'
import { Icon } from './icons'
import { Button, Spinner, cx } from './ui'

type Item = { file: File; state: 'queued' | 'hashing' | 'uploading' | 'verifying' | 'done' | 'error'; error?: string; doc?: DocumentRow }

/**
 * Uploads originals immediately when chosen (each upload is sealed on the server) and reports the
 * resulting document ids. Uploads run one at a time so progress is clear on slow connections.
 */
export function FilePicker({ target, onChange, capture, label = 'Add photos or files' }: { target: UploadTarget; onChange: (docs: DocumentRow[], busy: boolean) => void; capture?: boolean; label?: string }) {
  const input = useRef<HTMLInputElement>(null)
  const [items, setItems] = useState<Item[]>([])

  async function add(files: FileList | null) {
    if (!files?.length) return
    const start = items.length
    const next: Item[] = [...items, ...Array.from(files).map((file) => ({ file, state: 'queued' as const }))]
    setItems(next)
    const local = [...next]
    const emit = () => onChange(local.filter((i) => i.doc).map((i) => i.doc!), local.some((i) => !['done', 'error'].includes(i.state)))
    emit()
    for (let i = start; i < local.length; i++) {
      try {
        const r = await uploadOriginal(local[i].file, target, (s) => {
          local[i] = { ...local[i], state: s }
          setItems([...local])
        })
        local[i] = { ...local[i], state: 'done', doc: r.document }
      } catch (e) {
        local[i] = { ...local[i], state: 'error', error: (e as Error).message }
      }
      setItems([...local])
      emit()
    }
    if (input.current) input.current.value = ''
  }

  return (
    <div className="space-y-2">
      <input ref={input} type="file" multiple accept={ACCEPT} className="hidden" onChange={(e) => add(e.target.files)} {...(capture ? { capture: 'environment' } : {})} />
      <Button type="button" variant="secondary" icon="upload" onClick={() => input.current?.click()}>{label}</Button>
      {items.length > 0 && (
        <ul className="space-y-1.5">
          {items.map((i, idx) => (
            <li key={idx} className={cx('flex items-center gap-2 rounded-xl border px-3 py-2 text-sm', i.state === 'error' ? 'border-bad/40 bg-bad-soft' : 'border-line bg-surface-2')}>
              {i.state === 'done' ? <Icon name="check" className="size-4 text-ok" /> : i.state === 'error' ? <Icon name="alert" className="size-4 text-bad" /> : <Spinner className="size-4 text-muted" />}
              <span className="min-w-0 flex-1 truncate">{i.file.name}</span>
              <span className="shrink-0 text-xs text-muted">
                {i.state === 'error' ? <span className="text-bad">{i.error}</span>
                  : i.state === 'done' ? 'Sealed'
                  : i.state === 'hashing' ? 'Fingerprinting…' : i.state === 'uploading' ? 'Uploading…' : i.state === 'verifying' ? 'Server verifying…' : formatBytes(i.file.size)}
              </span>
            </li>
          ))}
        </ul>
      )}
      <p className="text-xs text-muted">Originals are kept exactly as uploaded (up to 50 MB each). The server re-checks each file’s fingerprint before sealing it.</p>
    </div>
  )
}
