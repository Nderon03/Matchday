import { Link } from 'react-router'
import { Icon, Logo, type IconName } from '../components/icons'
import { useSession } from '../lib/session'

const steps: { icon: IconName; title: string; body: string }[] = [
  { icon: 'camera', title: 'Capture as it happens', body: 'Repairs, inspections, messages, rent, notices, certificates, photos and video. Tenants report repairs and upload photos through their own link.' },
  { icon: 'lock', title: 'Sealed in order', body: 'Each entry gets a server timestamp and a SHA-256 fingerprint linked to the one before it. Entries are never edited; corrections are added alongside.' },
  { icon: 'anchor', title: 'Anchored publicly', body: 'Fingerprints are batched and timestamped through OpenTimestamps on the Bitcoin blockchain, so the record does not depend on trusting us.' },
  { icon: 'layers', title: 'Exported as a bundle', body: 'One click builds a paginated PDF with a chronology, an evidence register, gap report, exhibits and a verification code anyone can check.' },
]

const different: { title: string; body: string }[] = [
  { title: 'Verifiable without an account', body: 'Adjudicators, judges, tenants and advisers can check a bundle at letproof’s public verifier, or offline with the open specification and the standard ots tool.' },
  { title: 'Proof of what was given, and when', body: 'Share gas safety records, EICRs, the Renters’ Rights Act information sheet or a Form 4A through the tenant portal. Letproof records the exact file, when it was made available, first opened and acknowledged.' },
  { title: 'One record both sides can see', body: 'Tenants get a receipt for every report and message they send. A record the other side can see is a record people trust.' },
  { title: 'Bundles that tell you what is missing', body: 'Deposit dispute, possession or complaint bundles flag missing check-in evidence, late deposit protection, unacknowledged repairs and entries recorded long after the event.' },
]

export function Landing() {
  const { session } = useSession()
  return (
    <div className="min-h-dvh">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Logo />
        <nav className="flex items-center gap-1 text-sm font-medium sm:gap-3">
          <Link to="/verify" className="hidden rounded-xl px-3 py-2 text-muted hover:text-ink sm:inline">Verify a bundle</Link>
          <Link to="/pricing" className="rounded-xl px-3 py-2 text-muted hover:text-ink">Pricing</Link>
          {session ? (
            <Link to="/app" className="rounded-xl bg-brand px-4 py-2 text-brand-ink hover:bg-brand-hover">Open app</Link>
          ) : (
            <>
              <Link to="/login" className="rounded-xl px-3 py-2 text-muted hover:text-ink">Sign in</Link>
              <Link to="/signup" className="rounded-xl bg-brand px-4 py-2 text-brand-ink hover:bg-brand-hover">Start free</Link>
            </>
          )}
        </nav>
      </header>

      <section className="mx-auto max-w-6xl px-5 pb-16 pt-10 sm:pt-16">
        <div className="max-w-3xl animate-rise">
          <p className="inline-flex items-center gap-2 rounded-full bg-brand-soft px-3 py-1 text-xs font-semibold text-brand">
            <Icon name="shield" className="size-3.5" /> For self-managing landlords in England
          </p>
          <h1 className="mt-5 font-display text-[44px] font-semibold leading-[1.05] tracking-tight sm:text-6xl">
            The tenancy record<br />both sides can verify.
          </h1>
          <p className="mt-5 max-w-2xl text-lg leading-relaxed text-muted">
            Section 21 has gone. When a deposit, a repair or rent arrears is disputed, what you can show matters. Letproof keeps a tamper-evident,
            time-stamped history of the whole tenancy and turns it into evidence bundles that anyone can check.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <Link to={session ? '/app' : '/signup'} className="inline-flex h-12 items-center gap-2 rounded-xl bg-brand px-6 font-medium text-brand-ink hover:bg-brand-hover">
              Start free with one property <Icon name="chevron" className="size-4" />
            </Link>
            <Link to="/verify" className="inline-flex h-12 items-center gap-2 rounded-xl border border-line bg-surface px-6 font-medium hover:bg-surface-2">
              Check a bundle
            </Link>
          </div>
        </div>

        <div className="mt-14 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {steps.map((s, i) => (
            <div key={s.title} className="rounded-2xl border border-line bg-surface p-5 animate-rise" style={{ animationDelay: `${80 * i}ms` }}>
              <div className="grid size-10 place-items-center rounded-xl bg-brand-soft text-brand"><Icon name={s.icon} /></div>
              <h3 className="mt-4 font-semibold">{s.title}</h3>
              <p className="mt-1.5 text-sm leading-relaxed text-muted">{s.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="border-y border-line bg-surface">
        <div className="mx-auto grid max-w-6xl gap-10 px-5 py-16 lg:grid-cols-[1fr_1.4fr]">
          <div>
            <h2 className="font-display text-3xl font-semibold tracking-tight">Not another landlord app</h2>
            <p className="mt-3 text-muted">Keep your accounting and tax software. Letproof does one job: preserve the history of a tenancy so it can be relied on later.</p>
          </div>
          <div className="grid gap-6 sm:grid-cols-2">
            {different.map((d) => (
              <div key={d.title}>
                <h3 className="flex items-center gap-2 font-semibold"><Icon name="check" className="size-4 text-ok" />{d.title}</h3>
                <p className="mt-1.5 text-sm leading-relaxed text-muted">{d.body}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      <section className="mx-auto max-w-6xl px-5 py-16">
        <div className="grid gap-8 lg:grid-cols-2">
          <div className="rounded-2xl border border-line bg-surface p-6">
            <h2 className="font-display text-2xl font-semibold">What the seal proves, and what it does not</h2>
            <ul className="mt-4 space-y-3 text-sm leading-relaxed">
              <li className="flex gap-2"><Icon name="check" className="mt-0.5 size-4 shrink-0 text-ok" /><span><strong>Integrity:</strong> an entry and its files have not changed since they were recorded.</span></li>
              <li className="flex gap-2"><Icon name="check" className="mt-0.5 size-4 shrink-0 text-ok" /><span><strong>Timing:</strong> when our server recorded it, and (once anchored) that it existed by a public Bitcoin block time.</span></li>
              <li className="flex gap-2"><Icon name="check" className="mt-0.5 size-4 shrink-0 text-ok" /><span><strong>Delivery observed:</strong> when a document was made available, first opened and acknowledged in the tenant portal.</span></li>
              <li className="flex gap-2"><Icon name="info" className="mt-0.5 size-4 shrink-0 text-info" /><span><strong>Not authenticity of content:</strong> we cannot prove a photo shows what someone says it shows, or that a declared date is true. Both the declared and recorded dates are always shown.</span></li>
              <li className="flex gap-2"><Icon name="info" className="mt-0.5 size-4 shrink-0 text-info" /><span><strong>Not legal service or admissibility:</strong> whether a notice was validly served, or how evidence is weighed, is for the law and the tribunal. Letproof is not legal advice.</span></li>
            </ul>
          </div>
          <div className="rounded-2xl bg-brand p-6 text-brand-ink">
            <h2 className="font-display text-2xl font-semibold">Built for the Renters’ Rights Act</h2>
            <ul className="mt-4 space-y-2.5 text-sm leading-relaxed opacity-95">
              <li>· Tracks gas safety, EICR, EPC, alarms, right to rent, deposit and licensing records, each linked to its GOV.UK or legislation source</li>
              <li>· Information sheet and written-terms delivery tracking</li>
              <li>· Form 4A rent increase checks (notice period, once a year)</li>
              <li>· Rent schedule with arrears in months, for possession bundles</li>
              <li>· Landlord database registration record</li>
              <li>· AI reads uploaded certificates and suggests dates. You always confirm.</li>
            </ul>
            <Link to="/signup" className="mt-6 inline-flex h-11 items-center rounded-xl bg-white/95 px-5 text-sm font-semibold text-[#0f3d3e] hover:bg-white">Create your free record</Link>
          </div>
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-muted">
          <Logo className="text-base" />
          <div className="flex flex-wrap gap-4">
            <Link to="/verify">Verify</Link>
            <Link to="/pricing">Pricing</Link>
            <Link to="/legal/terms">Terms</Link>
            <Link to="/legal/privacy">Privacy</Link>
            <a href="https://github.com/nderon03/matchday/blob/main/letproof/docs/VERIFICATION.md" target="_blank" rel="noreferrer">Verification spec</a>
          </div>
          <p className="w-full text-xs">Letproof provides record-keeping tools, not legal advice. England only at present.</p>
        </div>
      </footer>
    </div>
  )
}
