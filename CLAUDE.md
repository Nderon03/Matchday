# MATCHDAY: project brief (read this first)

MATCHDAY organises regular amateur football (5/6/7/11-a-side): groups, invites, waiting lists, fair
teams, scores, goals/assists, MOTM votes and ratings, player cards that level up (Bronze → Hall of
Fame), seasons, payments via Stripe. Website **https://matchdayapp.org** + Android app.

## The owner
- UK sole trader ("Ned's Games"), not a developer: explain in plain English, briefly, no jargon.
- Uses **Windows + PowerShell** (commands must work there; quote values containing commas).
- Tests on a **Samsung Galaxy S8** (Android 8–9).
- Wants: everything tested before release, no failures, compact premium UI, nothing bigger.
- Working style that works: do the work, run every test suite, then post one message headed
  **"Ready to release"** with the exact commands (in order, each in its own `bash` block). Never say
  it's ready before every suite has passed. Say plainly what changed in the app and what to check.

## Code and branches
- GitHub: `Nderon03/Matchday`. Work branch so far: `claude/admiring-goldberg-oq3ccy` (the owner
  `git pull`s from it). Commit + push after each piece of work.
- Expo SDK 58, React Native 0.88, expo-router, TypeScript, TanStack Query, Supabase JS.

## Services (no secrets here, ever)
- **Supabase**: project `matchday-dev`, ref `liohqkyartgzjjpfkihh`, region eu-north-1, Postgres 17.
  Linked locally (`supabase link`) and connected to Claude via the Supabase connector. Migrations in
  `supabase/migrations` (latest: `20261101000076_seen_moments.sql`). Edge functions in
  `supabase/functions`: stripe-webhook, stripe-connect, payments-checkout, payments-host-action,
  payments-cron, send-notifications, session-weather, calendar-feed, delete-account.
  pg_cron jobs call SQL functions (deadlines, waitlist, host summary Mon 08:07, weekly recap Sun 18:13
  UTC, season rollover/nudges, etc.).
- **Stripe** (Connect, destination charges, test mode until `docs/SWITCH_OVER.md`): webhook →
  `https://liohqkyartgzjjpfkihh.supabase.co/functions/v1/stripe-webhook`. Function secrets:
  `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` (comma-separated if several endpoints),
  optional `PLATFORM_FEE_BPS` (default 0). Booking fee (paid by the player on top) is set in the
  `app_settings` table. Details: `docs/PAYMENTS.md`.
- **Resend** (email): function secrets `RESEND_API_KEY`, `EMAIL_FROM`, `REPORTS_EMAIL`.
- **Sentry** (crash reports): `EXPO_PUBLIC_SENTRY_DSN` and `SENTRY_AUTH_TOKEN` are set in EAS env.
  The owner declined to share a Sentry token with Claude: don't ask again.
- **Expo/EAS**: owner `nd3ron`, project id `b1278c51-5faf-468f-9e05-bffb852b857b`, Android package
  `app.matchday.android`, channel `production`, appVersionSource remote.
- **Netlify**: builds the website (`npx expo export --platform web`, publish `dist`) on push; edge
  function `netlify/edge-functions/link-preview.ts` adds link previews, icons and SEO text.
  Env: `EXPO_PUBLIC_SUPABASE_URL`, `EXPO_PUBLIC_SUPABASE_ANON_KEY`, `EXPO_PUBLIC_APP_URL`.
- **Google Play**: build v9 on Internal testing → being promoted to Closed testing. Needs 12 testers
  for 14 days (has ~10). Trader-status deadline **1 Feb 2027** (see `docs/TODO_ACCOUNT.md`).

## Over-the-air (OTA) rule: critical
Installed build **v9** has native fingerprint **`1c98e811c27678d282349c15774ff0298ffdf308`**.
Updates only reach it if the fingerprint is unchanged. So: no new native packages, no `app.json`
native/plugin changes, no app-icon/splash changes, **never edit `.gitignore`** (it's fingerprinted).
Check before every release: `npx @expo/fingerprint . | node -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>console.log(JSON.parse(s).hash))'`
Native changes waiting for the next store build: `docs/NEXT_UPDATE.md`.

## Release commands (owner runs these, in order)
```
git pull
npm install
npx supabase@latest db push --linked
npx supabase@latest functions deploy stripe-webhook --no-verify-jwt   # only if that function changed
npx eas-cli@27.3.0 update --channel production --environment production --platform android --message "..."
```
Then close/reopen the app twice on the phone. New native build (rare): `npx eas-cli@27.3.0 build --profile production --platform android`.
**Pending right now:** the owner hasn't yet run the release covering migrations 74–76, the
stripe-webhook payout fix, autofill, link-ups, weekly recap, seen-moments, loader and round icons.

## Tests (run all before saying "Ready to release")
- `npx tsc --noEmit -p .` · `npx expo lint` (0 errors) · `npx jest --selectProjects unit` (307)
- DB: `service postgresql start` then `npx jest --selectProjects db --runInBand` (141; resets the
  local DB via `scripts/db-reset-local.sh`, auth stub `supabase/tests/auth_stub.sql`)
- Payments end-to-end (real functions in Deno, fake Stripe): `./scripts/test-payments-e2e.sh` (11)
- Web: build first: `EXPO_PUBLIC_SUPABASE_URL=https://example.supabase.co EXPO_PUBLIC_SUPABASE_ANON_KEY=anon npx expo export -p web`
  then `node scripts/e2e-web-smoke.mjs`, `node scripts/e2e-web-visual.mjs` (every screen, 5 sizes,
  light/dark, console must be clean; `SKIP_FIT=1` skips the size pass), `./scripts/e2e-web-hostile.sh`
  (missing/empty data: must be 0 broken), `HEIGHTS_BASE=<old.json> ./scripts/e2e-web-heights.sh`
  (no screen may grow), accessibility sweep with axe-core (0 issues; rebuild the script if needed).
- Android bundle: `npx expo export -p android --output-dir <tmp>`; then the fingerprint check.
- Store screenshots: `STORE_SHOTS=1 node scripts/e2e-web-visual.mjs` then
  `node scripts/generate-store-screenshots.mjs <raw dir>` → `assets/store/screenshots` (8 shots).

## Design system and conventions
- Tokens `src/theme/tokens.ts` (dark + light; light colours meet WCAG AA 4.5:1). Components in
  `src/components/ui` (Button, Card variants default/alt/highlight/warning/danger, Input, Segmented,
  Chip, Sheet, Toast, StatTile, SwipeSelect, Stepper, Layout, States, ShowMore, adjustable helpers).
- **Compact**: never make things bigger; new content only where asked.
- Icons: subset Ionicons font. After using a new icon name run `python3 scripts/subset-icons.py`.
- Light-mode accent text: `useReadable()` / `readableOn()` (`src/theme/contrast.ts`).
- Dates: `src/domain/dates.ts` (fast en-GB text; don't use toLocaleDateString in render paths).
- Adjustable controls (pickers/steppers/score boxes): `adjustable()` + `touchOnly`.
- Login forms: `src/features/AuthForm.tsx` (`loginFields` hints; real <form> on web).
- Pop-ups: one at a time via `src/lib/spotlight.ts`. Celebration moments remember "seen" per
  ACCOUNT (`src/lib/seenMoments.ts`, table `seen_moments`), not just per device.
- Release notes card: add an entry at the top of `src/features/whatsNewData.ts` each release.
- Loading screen: website = pure HTML/CSS in `public/index.html` (outside #root, finished by
  `src/features/pageLoader.ts`); phone = `src/features/BootLoader.tsx` via `LaunchCurtain`.
- Website icons: round mark, `node scripts/generate-icons.js` (website only; `--all` = app icons,
  which need a new native build).
- Metro `inlineRequires` is on (faster start). Long lists use `useShowMore`.

## What exists (high level)
Groups/sessions/RSVP/waitlist/guests, fair line-ups, scores, goals/assists approval, MOTM + fair
ratings, payments (upfront holds, pay-after, late fines, booking fee, settle-up, refunds, payouts),
player cards (Bronze→Hall of Fame, animated tiers), medals, seasons + badges, Team of the Month,
partners/nemesis + link-ups + group best duos, weekly "your week" recap, host weekly summary,
weather, calendar feed, invites/QR/link previews, offline cache, What's new, reliability,
moderation/blocking, legal pages, account deletion. Audit report: `docs/AUDIT_2026-11.md`.

## Open to-dos
- Owner: run the pending release above; one real Stripe test-mode payment; promote to Closed testing;
  get 12 testers; trader status before 1 Feb 2027; Supabase Pro before public launch.
- Known/accepted: some tap targets are under 48dp (kept compact; Play pre-launch may warn).
  12 moderate npm-audit advisories in build tooling only.
