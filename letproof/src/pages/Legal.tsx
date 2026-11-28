import { Link, useParams } from 'react-router'
import { Logo } from '../components/icons'

// Plain-English starting points. They must be reviewed by a solicitor before Letproof takes payments.
const DOCS: Record<string, { title: string; body: string[] }> = {
  terms: {
    title: 'Terms of use (draft)',
    body: [
      'Letproof provides tools to record, seal, anchor and export information about residential tenancies. It does not provide legal advice and does not guarantee that any record will be accepted as evidence, that a notice was validly served, or that you are compliant with any law.',
      'You are responsible for the accuracy of what you record and for having a lawful basis to record and share information about other people, including tenants.',
      'Sealed entries cannot be edited. You can add annotations and corrections. You can erase a property or your account, which permanently deletes its records.',
      'Paid plans renew until cancelled. If a paid plan ends, your records remain readable and verifiable, but plan limits apply to new properties and bundle exports.',
      'Tenant portal links are private. Anyone with a link can submit information for that tenancy; replace the link if it is shared with the wrong person.',
    ],
  },
  privacy: {
    title: 'Privacy notice (draft)',
    body: [
      'Letproof stores account details, property and tenancy information, files you or your tenants upload, and logs of who accessed records. The landlord account owner is the controller of tenancy records; Letproof acts as processor for them.',
      'Data is stored with Supabase (database and file storage) and served through Netlify. Optional services: Stripe (payments), Anthropic (AI certificate reading, only for files you choose to read), Resend (reminder emails). Anchoring sends only cryptographic fingerprints (no personal data) to public OpenTimestamps calendars.',
      'Public verification shows a bundle’s code, date, purpose, town and postcode area, and fingerprints. It never shows names, addresses or content.',
      'Records are kept until you erase them. Erasure removes the ledger and files; fingerprints already anchored publicly cannot be linked back to you without the original data.',
      'You can request access to or erasure of your data. Tenants should contact the landlord who invited them.',
    ],
  },
}

export default function Legal() {
  const { doc = 'terms' } = useParams()
  const d = DOCS[doc] ?? DOCS.terms
  return (
    <div className="mx-auto max-w-2xl px-5 pb-20 pt-6">
      <Link to="/"><Logo /></Link>
      <h1 className="mt-10 font-display text-4xl font-semibold">{d.title}</h1>
      <div className="mt-6 space-y-4 leading-relaxed text-muted">{d.body.map((p) => <p key={p}>{p}</p>)}</div>
    </div>
  )
}
