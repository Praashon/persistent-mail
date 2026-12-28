# Persistent Mail

Persistent Mail is a private, personal, receive-only email alias inbox for a single owner. The owner
signs in with Google, names or randomly generates addresses on the configured mail domain, and
reads incoming messages across devices.

Repository: <https://github.com/praashon/temp-mail-unlimited>

> **Authority:** [`PLAN.md`](PLAN.md) is the canonical product, architecture, security, and
> acceptance specification. [`AGENTS.md`](AGENTS.md) contains durable instructions for coding
> agents. Live DNS changes, credential creation, and production deployment require explicit owner
> approval via [`docs/DNS_AND_DEPLOYMENT_CHECKLIST.md`](docs/DNS_AND_DEPLOYMENT_CHECKLIST.md).

## Boundaries and disclosures

Persistent Mail is a best-effort personal project with strict limits — not an unlimited public
email service.

- **Owner-only & capped:** 1 account (`OWNER_EMAIL`) with up to 30 active inboxes. Every other Google
  account is rejected, and there is no invite flow.
- **Custom or random addresses:** Choose a name (2–64 lowercase letters, digits, dots, hyphens, or
  underscores) or generate a random 26-character one. `hi`, `postmaster`, `abuse`, and
  `mailer-daemon` are reserved, and a deleted name can never be used again.
- **Clear or delete:** Clearing an inbox permanently deletes its messages and keeps the address
  receiving mail. Deleting an inbox also retires its address for good.
- **Long sessions:** Sign-in lasts 180 days (`SESSION_MAX_AGE_DAYS`, 1–365) and renews about once a
  day while the app is in use. Rotating `AUTH_SECRET` signs out every browser, but not paired phones.
- **Android pairing:** The "Mobile app" dialog pairs up to 10 phones with a one-time QR code and
  revokes them. The app is in [`android/`](android/); see
  [`docs/HANDOFF.md`](docs/HANDOFF.md#android-app-phase-3) to install it.
- **Background notifications (optional):** Web Push for browsers and Firebase for paired phones. Both
  stay off until their keys are set (see `.env.example`).
- **Receive-only:** No outbound sending, replying, or forwarding.
- **No attachments stored:** Attachment contents are discarded; only filename, media type, and size
  metadata are retained.
- **No time-based expiry:** Active addresses do not expire by time and deleted addresses stay
  reserved (never reassigned).
- **100-message FIFO retention:** Each inbox keeps the newest 100 messages (warning at 90); the
  101st evicts the oldest. Stored bodies are capped at 64 KiB combined text + sanitized HTML, and
  raw inbound messages over 2 MiB are rejected without truncation.
- **Owner inspection & audit logging:** The owner can inspect every inbox. This is disclosed on the
  sign-in page and in the privacy notice, and owner reads, exports, deletions, and account changes
  are recorded in the audit log (without logging message bodies or secrets).
- **No evasion or acceptance promises:** Persistent Mail does not provision Gmail accounts, rotate
  domains, change fingerprints, or bypass website email restrictions. It never promises acceptance
  by X/Twitter or any third party.
- **Not for high-stakes accounts:** Do not use it for banking, government, or primary recovery
  accounts.
- **No SLA:** Free-tier hosting is best effort, limits can change, and there is no uptime or
  delivery guarantee.

## Stack

| Layer | Technology |
| --- | --- |
| Web app & API | Next.js App Router, React, TypeScript, Tailwind CSS (deployed on Vercel Hobby for non-commercial personal use) |
| Mail ingress | Cloudflare DNS, Email Routing, and a minimal HMAC-signing Email Worker (`workers/mailto-router` in production; `workers/email-ingress` for a dedicated domain) |
| Database | Neon Postgres in preview/production; embedded PGlite (`pglite://memory` or `pglite://./.data/pglite`) for local dev/tests |
| Authentication | Google OAuth via Auth.js (`next-auth`) with server-enforced owner allowlist |
| Scheduled housekeeping | Protected daily Vercel cron (`vercel.json` -> `/api/cron/housekeeping`) |
| Shared contract | Workspace package `@persistent-mail/shared` (`packages/shared`) |

## Local setup

Prerequisites: **Node.js 22+** and **pnpm 12.x** (CI pins `12.25.1`).

1. **Install dependencies:**

   ```bash
   pnpm install
   ```

2. **Create `.env.local` from `.env.example`:**

   ```bash
   cp .env.example .env.local
   ```

   Never commit `.env.local` or real secrets. Key local defaults:
   - `DATABASE_URL=pglite://memory` (ephemeral in-memory PGlite) or `pglite://./.data/pglite`
     (persisted locally).
   - **Turnstile keys are optional.** Personal mode has no public form, so leave them blank.
   - **Updating an older `.env.local`:** set `MAX_ACCOUNTS=1`, `MAX_INBOXES_PER_ACCOUNT=30`, and
     `MAX_ACTIVE_INBOXES_GLOBAL=30`. Values in the file override the new defaults.
   - **Optional local-only `DEV_AUTH_BYPASS=true`:** To develop locally without Google OAuth
     credentials, you may set `DEV_AUTH_BYPASS=true` in `.env.local`. Never enable it in preview or
     production — environment validation throws if `DEV_AUTH_BYPASS=true` when
     `NODE_ENV=production` or `VERCEL_ENV=production`.
   - Set placeholder or locally generated values for `AUTH_SECRET`, `EMAIL_WEBHOOK_SECRET`, and
     `CRON_SECRET` (use at least 16 alphanumeric characters for `CRON_SECRET`).

3. **Run database migrations:**

   ```bash
   pnpm db:migrate
   ```

4. **Start the development server:**

   ```bash
   pnpm dev
   ```

5. **Send a synthetic inbound email locally (no live SMTP required):**

   ```bash
   pnpm dev:send-email
   ```

   This posts a signed synthetic fixture to the local webhook endpoint using
   `EMAIL_WEBHOOK_SECRET`.

## Verification commands

```bash
pnpm lint            # ESLint (--max-warnings=0)
pnpm format:check    # Prettier check across code, config, workflows, and docs
pnpm typecheck       # TypeScript checks for workspace packages, worker, and app
pnpm test            # Vitest application test suite (PGlite by default)
pnpm test:worker     # Cloudflare Email Worker test suite
pnpm build           # Production Next.js build
pnpm verify          # Runs lint, format:check, typecheck, test, test:worker, and build
```

Dry-run the Cloudflare Email Worker bundle without deploying:

```bash
pnpm --filter @persistent-mail/email-ingress exec wrangler deploy --dry-run
```

### Android app

Needs JDK 17 or later and an Android SDK with platform 35 (`ANDROID_HOME`):

```bash
cd android && ./gradlew testDebugUnitTest assembleDebug
```

### Optional PostgreSQL concurrency tests

By default, `pnpm test` runs against embedded PGlite. To validate row locking, uniqueness retries,
and cap enforcement against real PostgreSQL, run tests with `TEST_DATABASE_URL` pointing to a
disposable Postgres instance or Neon test branch (never production):

```bash
TEST_DATABASE_URL="postgres://user:pass@localhost:5432/persistent_mail_test" pnpm test
```

## Repository layout

```text
.
├── .github/workflows/ci.yml           # CI pipeline (lint, format, typecheck, tests, dry-run, build)
├── .github/workflows/android.yml      # Android unit tests and debug APK
├── android/                           # Native Android app (Kotlin, Gradle; not a pnpm package)
├── db/migrations/                     # Checked-in SQL migrations
├── docs/
│   ├── HANDOFF.md                     # Current state and next step
│   └── DNS_AND_DEPLOYMENT_CHECKLIST.md # Manual pre-flight DNS, secrets, cron & rollout checklist
├── packages/shared/                   # Shared constants, address helpers, webhook HMAC signing
├── scripts/                           # CLI utilities (db:migrate, dev:send-email)
├── src/                               # Next.js App Router app, API routes, auth, DB, security libs
├── tests/                             # Automated Vitest test suites
├── workers/email-ingress/             # Cloudflare Email Worker and wrangler.toml
├── workers/mailto-router/             # Paste-ready catch-all Email Worker for a shared domain
├── .env.example                       # Placeholder environment variable contract
├── next.config.ts                     # Security headers (CSP, Referrer-Policy, frame-ancestors)
├── vercel.json                        # Daily protected housekeeping cron configuration
├── AGENTS.md                          # Mandatory coding-agent instructions
├── PLAN.md                            # Canonical product, architecture, and security specification
└── persistent_mail_architecture_blueprint.md # Historical input (superseded by PLAN.md)
```

## Deployment

Before touching authoritative DNS, Cloudflare Email Routing, credentials, or Vercel/Worker
deployments, follow [`docs/DNS_AND_DEPLOYMENT_CHECKLIST.md`](docs/DNS_AND_DEPLOYMENT_CHECKLIST.md).
The placeholder receiving domain is `mail.example.com`; configure your own dedicated non-personal
domain and review the Cloudflare subdomain catch-all caveat in the checklist.

## Documentation

- [`AGENTS.md`](AGENTS.md): mandatory instructions for coding agents.
- [`PLAN.md`](PLAN.md): canonical architecture, limits, data contract, phases, and acceptance criteria.
- [`docs/HANDOFF.md`](docs/HANDOFF.md): current state, latest verification results, and next step.
- [`docs/DNS_AND_DEPLOYMENT_CHECKLIST.md`](docs/DNS_AND_DEPLOYMENT_CHECKLIST.md): manual DNS,
  subdomain catch-all, preview/production separation, secrets, cron, Worker CPU, and rollback
  checklist.
- [`persistent_mail_architecture_blueprint.md`](persistent_mail_architecture_blueprint.md):
  historical input, superseded by `PLAN.md`.
