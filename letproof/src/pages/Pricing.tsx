import { Link } from 'react-router'
import { Icon, Logo } from '../components/icons'

export const PLANS = [
  { key: 'free', name: 'Free', monthly: '£0', yearly: '£0', summary: '1 property. Everything needed to keep a sealed, verifiable record.',
    features: ['Sealed, anchored evidence timeline', 'Tenant portal: repairs, photos, messages', 'Delivery tracking for documents', 'Compliance checks and reminders', 'Bundle findings preview', 'Public verification of bundles'] },
  { key: 'landlord', name: 'Landlord', monthly: '£5', yearly: '£50', summary: 'Up to 3 properties, unlimited bundles.',
    features: ['Everything in Free', 'Up to 3 properties', 'Unlimited evidence bundles', 'AI certificate reader', 'Priority email support'] },
  { key: 'portfolio', name: 'Portfolio', monthly: '£19', yearly: '£190', summary: 'Up to 15 properties for growing portfolios.',
    features: ['Everything in Landlord', 'Up to 15 properties', 'Bulk compliance overview'] },
] as const

export default function Pricing() {
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Link to="/"><Logo /></Link>
        <Link to="/signup" className="rounded-xl bg-brand px-4 py-2 text-sm font-medium text-brand-ink">Start free</Link>
      </header>
      <main className="mx-auto max-w-6xl px-5 pb-20 pt-8">
        <h1 className="font-display text-4xl font-semibold tracking-tight sm:text-5xl">Simple pricing</h1>
        <p className="mt-3 max-w-2xl text-muted">Recording, sealing, anchoring and verification are free, because a record is only useful if it exists before you need it. You pay when you need bundles or more properties.</p>
        <div className="mt-10 grid gap-4 lg:grid-cols-4">
          {PLANS.map((p) => (
            <div key={p.key} className={`rounded-2xl border p-6 ${p.key === 'landlord' ? 'border-brand bg-brand-soft' : 'border-line bg-surface'}`}>
              <h2 className="font-semibold">{p.name}</h2>
              <p className="mt-2 text-3xl font-semibold">{p.monthly}<span className="text-sm font-normal text-muted">/month</span></p>
              {p.key !== 'free' && <p className="text-xs text-muted">or {p.yearly} a year</p>}
              <p className="mt-3 text-sm text-muted">{p.summary}</p>
              <ul className="mt-4 space-y-2 text-sm">{p.features.map((f) => <li key={f} className="flex gap-2"><Icon name="check" className="mt-0.5 size-4 shrink-0 text-ok" />{f}</li>)}</ul>
            </div>
          ))}
          <div className="rounded-2xl border border-line bg-surface p-6">
            <h2 className="font-semibold">Bundle pass</h2>
            <p className="mt-2 text-3xl font-semibold">£29<span className="text-sm font-normal text-muted"> once</span></p>
            <p className="mt-3 text-sm text-muted">One verifiable evidence bundle for a free-plan property, for when a dispute comes up.</p>
            <p className="mt-6 text-xs text-muted">Letting agents and professional landlords: per-tenancy pricing with team access is planned. <a className="text-brand underline" href="mailto:hello@letproof.app">Register interest</a>.</p>
          </div>
        </div>
        <p className="mt-8 text-xs text-muted">Prices in GBP. Cancel any time: your records stay readable and verifiable on the free plan. Letproof is a record-keeping tool, not legal advice.</p>
      </main>
    </div>
  )
}
