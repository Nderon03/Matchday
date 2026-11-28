// Date helpers working on ISO calendar dates (YYYY-MM-DD) in UTC, so results never shift with timezones.

export function parseDate(iso: string): Date {
  const [y, m, d] = iso.slice(0, 10).split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d))
}

export function toISODate(d: Date): string {
  return d.toISOString().slice(0, 10)
}

export function todayISO(now = new Date()): string {
  // UK local date
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/London' }).format(now)
}

export function addDays(iso: string, n: number): string {
  const d = parseDate(iso)
  d.setUTCDate(d.getUTCDate() + n)
  return toISODate(d)
}

function daysInMonth(y: number, m0: number) {
  return new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate()
}

/** Add calendar months, clamping to the end of shorter months (31 Jan + 1 month = 28/29 Feb). */
export function addMonths(iso: string, n: number, dayOverride?: number): string {
  const d = parseDate(iso)
  const day = dayOverride ?? d.getUTCDate()
  const total = d.getUTCMonth() + n
  const y = d.getUTCFullYear() + Math.floor(total / 12)
  const m0 = ((total % 12) + 12) % 12
  return toISODate(new Date(Date.UTC(y, m0, Math.min(day, daysInMonth(y, m0)))))
}

export function daysBetween(a: string, b: string): number {
  return Math.round((parseDate(b).getTime() - parseDate(a).getTime()) / 86400000)
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return '—'
  return parseDate(iso).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' })
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—'
  return new Date(iso).toLocaleString('en-GB', {
    day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/London',
  })
}

/** Exact server time in UTC, for integrity statements. */
export function formatUTC(iso: string): string {
  return new Date(iso).toISOString().replace('T', ' ').replace(/\.\d+Z$/, ' UTC')
}

export function formatGBP(pence: number): string {
  return new Intl.NumberFormat('en-GB', { style: 'currency', currency: 'GBP' }).format(pence / 100)
}
