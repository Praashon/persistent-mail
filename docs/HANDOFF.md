# Handoff

Last updated: 2026-12-28. Status: personal mode implemented, **not deployed**.
[`PLAN.md`](../PLAN.md) is the canonical specification.

## Current architecture

- **App:** Next.js 15 App Router on Node.js, intended for Vercel Hobby. Server-rendered pages plus
  JSON routes under `src/app/api`.
- **Sign-in:** Google OAuth through Auth.js. Only `OWNER_EMAIL` can sign in. Sessions are signed
  JWT cookies; access checks re-read the user row from the database on every request.
- **Database:** Neon Postgres in preview/production, PGlite locally. One migration,
  `db/migrations/0001_initial_schema.sql`.
- **Mail ingress:** the Cloudflare Email Worker (`workers/email-ingress`) signs each raw message and
  posts it to `/api/webhooks/email`, which verifies, parses, sanitizes, and stores it.
- **Housekeeping:** daily Vercel cron to `/api/cron/housekeeping`.

## What changed for personal mode

- Defaults: 1 account, 15 active inboxes (per account and global), 15 inbox creations per hour.
- Sessions last `SESSION_MAX_AGE_DAYS` (default 180, 1–365). `SessionKeepalive` in the site header
  calls `/api/auth/session` when the last renewal is more than 24 hours old.
- A database failure during renewal keeps the session. Auth.js would otherwise delete the cookie.
- Any email other than `OWNER_EMAIL` is rejected with `owner_only`, including leftover member rows.
- `/api/invite-requests` and `/api/invites/redeem` return 404 `ENDPOINT_DISABLED`; `/onboarding`
  redirects. Invite links and copy are gone from the landing, sign-in, privacy, and owner pages.
- `TURNSTILE_*` variables are optional.
- Rejected sign-ins log `auth_signin_rejected` with the provider and reason, never the email.
- `pnpm db:migrate` and `pnpm dev:send-email` load `.env.local`; shell variables take precedence.
- No schema change.

## Custom address names

- `POST /api/inboxes` accepts `{ "localPart": "netflix" }`. An empty body or blank name creates a
  random 26-character address.
- Names are trimmed and lowercased: 2–64 letters, digits, dots, hyphens, or underscores, no
  punctuation at either end, no `..`. Rules live in `packages/shared/src/address.ts`.
- `hi`, `postmaster`, `abuse`, and `mailer-daemon` are reserved (`RESERVED_LOCAL_PARTS`).
- Active and deleted names both return `409 ADDRESS_ALREADY_TAKEN`; deleted names are never reused.
- The repository's Email Worker and webhook already accept these names.

## Verified on 2026-12-28

- Lint, format check, type-check, app tests, worker tests, and production build pass.
- The 4 Postgres concurrency tests pass against a disposable Postgres 17 container. They are skipped
  unless `TEST_DATABASE_URL` is set.
- Local dev server with Postgres 17 and headless Chromium: owner sign-in, non-owner rejection,
  180-day cookie, daily renewal, session surviving a stopped database, 15-inbox limit, sign-out.

Not verified: real Google OAuth, Neon, Vercel, live mail delivery, screen readers.

## Next step

Connect Neon, Google OAuth, Vercel, and the `Mail to Router` integration. Follow
[`DNS_AND_DEPLOYMENT_CHECKLIST.md`](DNS_AND_DEPLOYMENT_CHECKLIST.md); DNS, credentials, and deploys
each need explicit owner approval.

`Mail to Router` is the existing catch-all Email Worker on the production domain. Per `PLAN.md` §4 it
may dispatch 26-character Base32 recipients to the signed webhook and must leave its other routing
rules untouched.

**Blocker for custom names in production:** that 26-character match misses names like `netflix`, so
their mail would never reach this app. Decide how the router identifies them first, for example by
sending every recipient no other rule matches to the webhook, which returns 404 for unknown names.

## Follow-ups

- An existing `.env.local` with `MAX_ACCOUNTS=10`, `MAX_INBOXES_PER_ACCOUNT=5`, and
  `MAX_ACTIVE_INBOXES_GLOBAL=50` overrides the new defaults.
- Unused code kept on purpose: `/owner/invites` and `/owner/requests` pages and their APIs, the
  invite service, Turnstile helper and CSP entries, `InviteRequestForm`, `OnboardingForm`, and the
  pending-invite session fields.
