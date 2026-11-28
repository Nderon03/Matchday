import type { RuleState } from '../lib/rules/england'
import { Badge } from './ui'

const MAP: Record<RuleState, { tone: 'ok' | 'warn' | 'bad' | 'info' | 'neutral'; label: string }> = {
  ok: { tone: 'ok', label: 'Recorded' },
  due_soon: { tone: 'warn', label: 'Due soon' },
  overdue: { tone: 'bad', label: 'Overdue' },
  missing: { tone: 'bad', label: 'Not recorded' },
  attention: { tone: 'warn', label: 'Check' },
  info: { tone: 'info', label: 'Upcoming' },
}

export function RuleBadge({ state }: { state: RuleState }) {
  const m = MAP[state]
  return <Badge tone={m.tone} icon={state === 'ok' ? 'check' : state === 'overdue' || state === 'missing' ? 'alert' : undefined}>{m.label}</Badge>
}
