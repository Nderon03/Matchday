# Letproof

**The tenancy record both sides can verify.** Letproof is evidence infrastructure for residential tenancies in England. It keeps an append-only, hash-chained, publicly anchored record of a tenancy and exports purpose-built evidence bundles that anyone can verify.

- Strategy, research and product spec: [docs/STRATEGY.md](docs/STRATEGY.md)
- Evidence architecture and verification spec: [docs/VERIFICATION.md](docs/VERIFICATION.md)

> This folder is a self-contained app, independent of the Matchday app in the repository root. It can be moved to its own repository unchanged.

## Architecture

| Layer | Choice | Why |
|---|---|---|
| Web app | React 19, Vite, TypeScript, Tailwind v4, TanStack Query, React Router | Mobile-first PWA: landlords on site, tenants without installing anything |
| Data, auth, files | Supabase (Postgres, Auth, private Storage bucket) | Row Level Security, plus evidence rules enforced by triggers in the database itself |
| Server functions | Netlify Functions (`netlify/functions`, served at `/api/*`) | Service-role work: brokered uploads and downloads, anchoring, billing, AI, email |
| Anchoring | OpenTimestamps public calendars (free) | Proof of existence that does not depend on Letproof |
| Optional | Stripe (billing), Anthropic `claude-opus-5-5` (certificate reader), Resend (reminder emails) | Each switches off cleanly when its keys are absent (`/api/config`) |

### Database (`supabase/migrations`)

| Area | Tables |
|---|---|
| Accounts | `profiles`, `workspaces` (plan, quota, credits, Stripe ids), `workspace_members` (owner / manager / viewer, ready for agent teams) |
| Tenancies | `properties` (one evidence ledger each, `jurisdiction` column for future UK nations), `tenancies` (+ private `portal_token`), `tenants`, `rent_changes` |
| Evidence | `evidence_events` (sealed, hash-linked ledger), `documents` (server-hashed originals), `upload_intents`, `anchor_batches`, `anchor_proofs`, `access_log` |
| Working records (every change mirrored into the ledger) | `repair_requests`, `rent_payments`, `compliance_records`, `deliveries`, `portal_messages`, `bundles` |
| Operations | `reminder_log`, `stripe_events` (webhook idempotency), `ai_extractions`, `erasure_log` |

### Permissions

- Members read their own workspace through RLS. Owner and manager can write; viewer can only read.
- Every evidence write goes through `SECURITY DEFINER` RPCs.
- Tenants use only token-scoped RPCs (`portal_*`).
- The public uses `public_verify_bundle` and the `anchor_batches` roots, which carry no personal data.
- Plan, quota, credits and the admin flag cannot be changed by users (column-level grants).
- Storage has **no** client policies: every upload and download is a short-lived signed URL issued by a function that checks access and logs it.

### Main user journeys (all covered by the end-to-end run)

1. Sign up → add property → add tenancy and tenants.
2. Record evidence (inspection with photos, communication, contractor visit, notice) → sealed, then anchored hourly.
3. Compliance: record a certificate (optionally AI-read) → give a copy to the tenant through the portal → opened and acknowledged are recorded by the server.
4. Tenant uses a private link → reports a repair with photos and messages → gets a receipt with a fingerprint. The landlord updates the repair and the tenant sees it.
5. Rent: payments, voids with reasons, rent changes with Form 4A checks → arrears in months.
6. Bundle: choose a purpose → findings preview (free) → export (pass or plan) → PDF plus manifest → anyone verifies at `/verify` or offline.

## Run locally (free, no external accounts)

Requirements: Node 20+, Docker.

```bash
cd letproof
npm install
npx supabase start          # local Postgres, Auth, Storage
npx supabase db reset       # apply migrations
cp .env.example .env.local  # fill in the keys printed by `supabase start` (anon + service role)
npm run dev                 # http://localhost:5173 (also serves /api/* functions locally)
```

To make yourself an admin: `psql postgresql://postgres:postgres@127.0.0.1:54322/postgres -c "update profiles set is_admin = true where id = (select id from auth.users where email = 'you@example.com')"`. The admin dashboard can then grant bundle passes or a complimentary plan, which lets you use every feature without billing.

### Tests

```bash
npm run typecheck
npm run test:unit                 # integrity primitives, OpenTimestamps format, rules, rent maths
npm test                          # + integration tests against local Supabase (RLS, append-only, tamper detection, portal, functions, anchoring)
node scripts/verify-bundle.mjs <manifest.json> [originals/]
```

## Deploy (when you are ready; both have free tiers)

1. **Supabase:** create a project, run `npx supabase link` then `npx supabase db push`. In Auth settings set the Site URL to your Netlify URL, and add `/update-password` and `/app` to the redirect URLs. Turn on email confirmations.
2. **Netlify:** new site from this repository, **Base directory `letproof`**. Set the environment variables from `.env.example`: `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `APP_URL`. The scheduled functions (`anchor` hourly, `reminders` daily) deploy automatically.
3. **Optional, any time:**
   - Stripe: create the products and prices listed in `.env.example`, then add the webhook `https://<site>/api/stripe-webhook` for `checkout.session.completed` and `customer.subscription.*`.
   - `ANTHROPIC_API_KEY` for the certificate reader.
   - `RESEND_API_KEY` and `EMAIL_FROM` for reminders.
4. After the first deploy, sign in as admin and press **Run anchoring now**. Then check that a batch appears and, a few hours later, shows as confirmed.

## Manual follow-ups before taking money

- Have a solicitor review the terms and privacy notice (`src/pages/Legal.tsx`, currently marked as drafts) and the rule wording in `src/lib/rules/england.ts`. Re-review the rules whenever GOV.UK guidance changes, and update `RULES_REVIEWED_ON`.
- Confirm the Ground 8 arrears threshold and the landlord database dates against official sources.
- Check the domain and trademark availability for "Letproof".
- Register with the ICO as a data controller (a fee applies).
