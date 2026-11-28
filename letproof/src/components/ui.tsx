import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes, type TextareaHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Icon, type IconName } from './icons'

export function cx(...c: (string | false | null | undefined)[]) {
  return c.filter(Boolean).join(' ')
}

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger'
export function Button({ variant = 'primary', size = 'md', loading, icon, className, children, disabled, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; loading?: boolean; icon?: IconName }) {
  return (
    <button
      {...p}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl font-medium transition-[background,box-shadow,transform,opacity] active:scale-[0.98] disabled:opacity-55 disabled:active:scale-100 select-none whitespace-nowrap',
        size === 'sm' && 'h-8 px-3 text-sm',
        size === 'md' && 'h-10 px-4 text-sm',
        size === 'lg' && 'h-12 px-5 text-base',
        variant === 'primary' && 'bg-brand text-brand-ink hover:bg-brand-hover shadow-sm',
        variant === 'secondary' && 'bg-surface text-ink border border-line hover:bg-surface-2',
        variant === 'ghost' && 'text-ink hover:bg-surface-2',
        variant === 'danger' && 'bg-bad text-white hover:opacity-90',
        className,
      )}
    >
      {loading ? <Spinner className="size-4" /> : icon ? <Icon name={icon} className="size-4" /> : null}
      {children}
    </button>
  )
}

export function Spinner({ className }: { className?: string }) {
  return <span className={cx('inline-block animate-spin rounded-full border-2 border-current border-r-transparent', className ?? 'size-5')} role="status" aria-label="Loading" />
}

export function Field({ label, hint, error, children, id }: { label: string; hint?: ReactNode; error?: string | null; children: ReactNode; id?: string }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="block text-sm font-medium text-ink">
        {label}
      </label>
      {children}
      {hint && !error && <p className="text-xs text-muted">{hint}</p>}
      {error && <p className="text-xs text-bad">{error}</p>}
    </div>
  )
}

const inputBase = 'rounded-xl border border-line bg-surface px-3 text-[15px] text-ink placeholder:text-muted/70 focus:border-brand focus:outline-none focus:ring-2 focus:ring-brand/20 disabled:opacity-60'
const inputCls = (extra?: string) => cx(inputBase, /(^|\s)(w-|min-w-|max-w-|flex-1)/.test(extra ?? '') ? '' : 'w-full', extra)

export function Input({ label, hint, error, className, ...p }: InputHTMLAttributes<HTMLInputElement> & { label?: string; hint?: ReactNode; error?: string | null }) {
  const id = useId()
  const el = <input id={id} {...p} className={inputCls(cx('h-11', className))} aria-invalid={!!error || undefined} />
  return label ? <Field label={label} hint={hint} error={error} id={id}>{el}</Field> : el
}

export function Textarea({ label, hint, error, className, ...p }: TextareaHTMLAttributes<HTMLTextAreaElement> & { label?: string; hint?: ReactNode; error?: string | null }) {
  const id = useId()
  const el = <textarea id={id} rows={4} {...p} className={inputCls(cx('py-2.5 leading-relaxed', className))} />
  return label ? <Field label={label} hint={hint} error={error} id={id}>{el}</Field> : el
}

export function Select({ label, hint, className, children, ...p }: SelectHTMLAttributes<HTMLSelectElement> & { label?: string; hint?: ReactNode }) {
  const id = useId()
  const el = (
    <select id={id} {...p} className={inputCls(cx('h-11 appearance-none bg-[length:16px] bg-[right_12px_center] bg-no-repeat pr-9', className))}
      style={{ backgroundImage: "url(\"data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='%23888' stroke-width='2'%3E%3Cpath d='m6 9 6 6 6-6'/%3E%3C/svg%3E\")" }}>
      {children}
    </select>
  )
  return label ? <Field label={label} hint={hint} id={id}>{el}</Field> : el
}

export function Checkbox({ label, hint, checked, onChange }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void }) {
  const id = useId()
  return (
    <label htmlFor={id} className="flex cursor-pointer items-start gap-3 rounded-xl border border-line bg-surface p-3 hover:bg-surface-2">
      <input id={id} type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-0.5 size-4 accent-[var(--brand)]" />
      <span>
        <span className="block text-sm font-medium">{label}</span>
        {hint && <span className="block text-xs text-muted">{hint}</span>}
      </span>
    </label>
  )
}

export function Card({ className, children, ...p }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div {...p} className={cx('rounded-2xl border border-line bg-surface', className)}>{children}</div>
}

type Tone = 'ok' | 'warn' | 'bad' | 'info' | 'neutral' | 'brand'
export function Badge({ tone = 'neutral', children, icon }: { tone?: Tone; children: ReactNode; icon?: IconName }) {
  return (
    <span className={cx('inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium whitespace-nowrap',
      tone === 'ok' && 'bg-ok-soft text-ok', tone === 'warn' && 'bg-warn-soft text-warn', tone === 'bad' && 'bg-bad-soft text-bad',
      tone === 'info' && 'bg-info-soft text-info', tone === 'neutral' && 'bg-surface-2 text-muted', tone === 'brand' && 'bg-brand-soft text-brand')}>
      {icon && <Icon name={icon} className="size-3" />}
      {children}
    </span>
  )
}

export function Skeleton({ className }: { className?: string }) {
  return <div className={cx('skeleton', className)} aria-hidden />
}

export function LoadingBlock({ rows = 3 }: { rows?: number }) {
  return (
    <div className="space-y-3" aria-busy>
      {Array.from({ length: rows }, (_, i) => <Skeleton key={i} className="h-16" />)}
    </div>
  )
}

export function EmptyState({ icon = 'inbox', title, children, action }: { icon?: IconName; title: string; children?: ReactNode; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center rounded-2xl border border-dashed border-line px-6 py-10 text-center animate-fade">
      <div className="mb-3 grid size-12 place-items-center rounded-2xl bg-brand-soft text-brand"><Icon name={icon} className="size-6" /></div>
      <h3 className="font-semibold">{title}</h3>
      {children && <div className="mt-1 max-w-md text-sm text-muted">{children}</div>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function ErrorState({ error, onRetry }: { error: unknown; onRetry?: () => void }) {
  return (
    <div role="alert" className="flex items-start gap-3 rounded-2xl border border-bad/30 bg-bad-soft p-4 text-sm text-bad animate-fade">
      <Icon name="alert" className="mt-0.5 size-5 shrink-0" />
      <div className="flex-1">
        <p className="font-medium">Something went wrong</p>
        <p className="mt-0.5 opacity-90">{(error as Error)?.message ?? String(error)}</p>
      </div>
      {onRetry && <Button size="sm" variant="secondary" onClick={onRetry}>Try again</Button>}
    </div>
  )
}

export function Notice({ tone = 'info', title, children, icon }: { tone?: Exclude<Tone, 'neutral' | 'brand'>; title?: string; children: ReactNode; icon?: IconName }) {
  return (
    <div className={cx('flex gap-3 rounded-2xl p-4 text-sm',
      tone === 'info' && 'bg-info-soft text-info', tone === 'warn' && 'bg-warn-soft text-warn', tone === 'bad' && 'bg-bad-soft text-bad', tone === 'ok' && 'bg-ok-soft text-ok')}>
      <Icon name={icon ?? (tone === 'ok' ? 'check' : tone === 'info' ? 'info' : 'alert')} className="mt-0.5 size-4 shrink-0" />
      <div className="space-y-1 [&_a]:underline">
        {title && <p className="font-semibold">{title}</p>}
        <div className="opacity-95">{children}</div>
      </div>
    </div>
  )
}

/** Modal on desktop, bottom sheet on phones. */
export function Dialog({ open, onClose, title, description, children, footer, wide }: { open: boolean; onClose: () => void; title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (!open) return
    const prev = document.activeElement as HTMLElement | null
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose()
    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    setTimeout(() => ref.current?.querySelector<HTMLElement>('input,textarea,select,button:not([data-close])')?.focus(), 30)
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
      prev?.focus()
    }
  }, [open, onClose])
  if (!open) return null
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-6" role="dialog" aria-modal aria-label={title}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px] animate-fade" onClick={onClose} />
      <div ref={ref} className={cx('relative flex max-h-[92dvh] w-full flex-col rounded-t-3xl border border-line bg-surface shadow-2xl animate-sheet sm:rounded-3xl', wide ? 'sm:max-w-2xl' : 'sm:max-w-lg')}>
        <div className="flex items-start gap-3 border-b border-line px-5 py-4">
          <div className="flex-1">
            <h2 className="text-lg font-semibold">{title}</h2>
            {description && <div className="mt-0.5 text-sm text-muted">{description}</div>}
          </div>
          <button data-close onClick={onClose} className="grid size-9 place-items-center rounded-xl text-muted hover:bg-surface-2" aria-label="Close"><Icon name="x" className="size-5" /></button>
        </div>
        <div className="flex-1 overflow-y-auto px-5 py-4">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-line px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">{footer}</div>}
      </div>
    </div>,
    document.body,
  )
}

type Toast = { id: number; text: string; tone: 'ok' | 'bad' | 'info' }
const ToastCtx = createContext<(text: string, tone?: Toast['tone']) => void>(() => {})
export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<Toast[]>([])
  const push = useCallback((text: string, tone: Toast['tone'] = 'ok') => {
    const id = Date.now() + Math.random()
    setToasts((t) => [...t, { id, text, tone }])
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== id)), tone === 'bad' ? 7000 : 3800)
  }, [])
  return (
    <ToastCtx.Provider value={push}>
      {children}
      <div className="pointer-events-none fixed inset-x-0 bottom-20 z-[60] flex flex-col items-center gap-2 px-4 sm:bottom-6" aria-live="polite">
        {toasts.map((t) => (
          <div key={t.id} className={cx('pointer-events-auto flex max-w-md items-center gap-2 rounded-2xl px-4 py-3 text-sm font-medium shadow-lg animate-rise',
            t.tone === 'ok' && 'bg-ink text-bg', t.tone === 'bad' && 'bg-bad text-white', t.tone === 'info' && 'bg-info text-white')}>
            <Icon name={t.tone === 'ok' ? 'check' : t.tone === 'bad' ? 'alert' : 'info'} className="size-4 shrink-0" />
            {t.text}
          </div>
        ))}
      </div>
    </ToastCtx.Provider>
  )
}
export const useToast = () => useContext(ToastCtx)

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: string; count?: number }[] }) {
  return (
    <div role="tablist" className="-mx-4 flex gap-1 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0">
      {items.map((i) => (
        <button key={i.value} role="tab" aria-selected={value === i.value} onClick={() => onChange(i.value)}
          className={cx('relative h-9 shrink-0 rounded-xl px-3 text-sm font-medium transition-colors', value === i.value ? 'bg-ink text-bg' : 'text-muted hover:bg-surface-2 hover:text-ink')}>
          {i.label}
          {i.count !== undefined && i.count > 0 && <span className={cx('ml-1.5 rounded-full px-1.5 text-xs', value === i.value ? 'bg-bg/20' : 'bg-surface-2')}>{i.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function HashText({ hash, short = true, label }: { hash: string; short?: boolean; label?: string }) {
  const [copied, setCopied] = useState(false)
  return (
    <button
      type="button"
      title={`${label ?? 'SHA-256'}: ${hash} (click to copy)`}
      onClick={() => navigator.clipboard?.writeText(hash).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1200) })}
      className="hash inline-flex items-center gap-1 rounded-md px-1 text-muted hover:bg-surface-2 hover:text-ink"
    >
      {short ? `${hash.slice(0, 10)}…${hash.slice(-6)}` : hash}
      <Icon name={copied ? 'check' : 'copy'} className="size-3" />
    </button>
  )
}

export function PageHeader({ title, subtitle, actions, back }: { title: ReactNode; subtitle?: ReactNode; actions?: ReactNode; back?: ReactNode }) {
  return (
    <div className="mb-6 animate-rise">
      {back}
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-3xl font-semibold tracking-tight sm:text-[34px]">{title}</h1>
          {subtitle && <div className="mt-1 text-sm text-muted">{subtitle}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
      </div>
    </div>
  )
}
