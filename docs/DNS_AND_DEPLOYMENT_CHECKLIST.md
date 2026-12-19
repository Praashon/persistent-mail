# DNS and Deployment Pre-Flight Checklist

> **Manual owner approval required.** Do not change authoritative DNS, configure live Email Routing,
> create or rotate provider credentials, send invitations, purchase services, or deploy to
> production until every relevant check below is completed and explicitly approved by the owner.

This checklist implements Phase 6 of [`PLAN.md`](../PLAN.md) before connecting Persistent Mail to
live DNS, email ingress, or hosted services. All provider limits and platform behaviors are mutable
and must be re-verified against primary documentation at cutover time.

---

## 1. Domain Registrar & Cloudflare Pre-Flight Check

- [ ] **Choose a dedicated non-personal receiving domain** (placeholder `mail.example.com`). Using
      a dedicated domain keeps your personal name out of generated addresses and allows native
      Cloudflare Email Routing catch-all rules (`*@<domain>`) without touching personal mail.
- [ ] **Verify authoritative nameservers at your registrar:** Confirm the current delegated
      nameservers and registration status for your domain (`example.com`) using the registry portal
      and DNS lookup tools (`dig NS example.com`).
- [ ] **Snapshot every existing DNS record** before modifying nameservers or onboarding the zone to
      Cloudflare (export zone file or save full query output offline — never commit real tokens):
  - Apex `A` and `AAAA` records
  - `CNAME` records (including `www` and any service subdomains)
  - Existing `MX` records (priority and target hosts)
  - `TXT` records, including **SPF** (`v=spf1 ...`)
  - **DMARC** (`_dmarc.example.com`)
  - Existing DKIM selector records (`*._domainkey.example.com`) and any CAA records
- [ ] **Preserve apex website and existing email delivery:** Confirm Cloudflare imported all
      existing apex website and email records accurately, and do **not** replace or delete apex `MX`
      records that carry existing mail.
- [ ] **Verify propagation and rollback baseline:** Confirm you know how to revert nameservers or
      individual MX/TXT records from your snapshot if anything breaks.

---

## 2. Cloudflare Email Routing Subdomain Catch-All Caveat (CRITICAL)

> **Critical platform constraint:** Official Cloudflare Email Routing documentation restricts native
> **catch-all** routing rules (`*@domain`) to the **apex domain**. Subdomains (such as
> `mail.example.com`) natively support **literal** routing rules (exact recipient addresses), not
> guaranteed native wildcard catch-all rules to an Email Worker.

Do **not** assume `*@mail.example.com` can be routed directly to the Email Worker as a catch-all
under the `example.com` zone. Complete the verification below and pick one of the three options
before changing production DNS:

### Verification Steps

- [ ] Onboard a test/preview zone (or inspect the `example.com` zone in read-only mode) in
      Cloudflare Dashboard -> **Email** -> **Email Routing** -> **Routing rules**.
- [ ] Re-read current official Cloudflare Email Routing documentation for subdomain support and
      catch-all rules.
- [ ] Verify whether your Cloudflare account currently allows creating a catch-all rule targeting
      `*@<subdomain>` bound to an Email Worker (not just the apex domain).
- [ ] Confirm any added subdomain `MX` / `TXT` records are scoped strictly to the receiving
      subdomain and do not overwrite apex `example.com` mail records.

### Choose One Option Before Cutover

1. **Option 1 — Verify current Cloudflare behavior on `mail.example.com` / preview zone:**
   Proceed with subdomain catch-all routing _only_ if you confirm directly in Cloudflare that
   subdomain catch-all routing to an Email Worker is currently supported and passes end-to-end
   testing on a preview subdomain first.
2. **Option 2 — Dedicated zone / apex domain solely for Persistent Mail (recommended):**
   Register or delegate a separate non-personal domain dedicated strictly to Persistent Mail so its
   **apex** supports the native catch-all (`*@<dedicated-domain>`) -> Email Worker. This avoids
   exposing a personal domain name and leaves any other website and email delivery completely
   untouched. Update `MAIL_DOMAIN` in Vercel and `workers/email-ingress/wrangler.toml` accordingly.
3. **Option 3 — Future opt-in Cloudflare Email Routing API literal-rule sync (not implemented):**
   Keep a subdomain and synchronize explicit literal rules per active inbox (within the
   50-active-inbox global cap) through the Cloudflare Email Routing API on inbox create/delete.
   **This integration is not implemented.** Do not build it without explicit owner approval, a
   scoped least-privilege Cloudflare API token plan, and an update to `PLAN.md`.

- [ ] Document the selected option and record owner sign-off before proceeding to live DNS changes.

---

## 3. Preview vs. Production Separation

Keep preview and production completely isolated: separate Neon branches, separate Vercel env vars,
separate Worker environments/secrets, separate Turnstile widgets, and separate Google OAuth redirect
configuration where applicable.

### Neon Postgres

- [ ] Create separate `preview` and `production` branches in Neon.
- [ ] Run repository migrations (`pnpm db:migrate`) against each branch independently using that
      branch's `DATABASE_URL` (never share one DB between preview and production).
- [ ] Confirm direct database credentials remain strictly server-side (never `NEXT_PUBLIC_*`).

### Vercel Hobby Environment Variables

Configure all 15 variables from [`PLAN.md`](../PLAN.md) §10 (plus optional quota overrides) in
Vercel with distinct values for **Preview** and **Production**:

- [ ] `DATABASE_URL` (Neon `preview` vs `production` branch URL)
- [ ] `AUTH_SECRET` (unique random secret per environment, e.g., `openssl rand -base64 32`)
- [ ] `AUTH_GOOGLE_ID` (Google OAuth client ID)
- [ ] `AUTH_GOOGLE_SECRET` (Google OAuth client secret)
- [ ] `OWNER_EMAIL` (exact owner Google email; normalized to lowercase at runtime)
- [ ] `MAIL_DOMAIN` (placeholder `mail.example.com` — replace with dedicated non-personal domain in production; separate test domain in preview)
- [ ] `EMAIL_WEBHOOK_SECRET` (unique random HMAC secret matching the corresponding Worker env)
- [ ] `TURNSTILE_SECRET_KEY` (real widget secret key; **not** the `1x00...` dummy test key)
- [ ] `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (real widget site key; **not** the `1x00...` dummy test key)
- [ ] `MAX_ACCOUNTS` (default `10`)
- [ ] `MAX_INBOXES_PER_ACCOUNT` (default `5`)
- [ ] `MAX_MESSAGES_PER_INBOX` (default `100`)
- [ ] `MAX_RAW_EMAIL_BYTES` (default `2097152` — lower if Worker CPU exceeds 10 ms)
- [ ] `MAX_STORED_BODY_BYTES` (default `65536`)
- [ ] `CRON_SECRET` (random secret with **at least 16 alphanumeric characters**, e.g.,
      `openssl rand -hex 24`)
- [ ] Optional overrides (confirm defaults or set explicitly):
  - `MAX_ACTIVE_INBOXES_GLOBAL` (default `50`)
  - `DB_QUOTA_BYTES` (default `1000000000`)
  - `QUOTA_PROVISIONING_STOP_PCT` (default `75`)
  - `QUOTA_WRITE_PAUSE_PCT` (default `90`)
- [ ] **Confirm `DEV_AUTH_BYPASS` is NEVER set to `true` (and preferably unset) in Vercel Preview
      and Production.** Startup rejects `DEV_AUTH_BYPASS=true` in production.

### Cloudflare Worker Secrets & Vars

Never commit `WEBHOOK_URL` or `EMAIL_WEBHOOK_SECRET` in `workers/email-ingress/wrangler.toml`. Set
them per environment with Wrangler (only after owner approval):

- [ ] Preview Worker secrets:
  - `wrangler secret put WEBHOOK_URL --env preview`
  - `wrangler secret put EMAIL_WEBHOOK_SECRET --env preview` (must match Vercel Preview)
- [ ] Production Worker secrets:
  - `wrangler secret put WEBHOOK_URL --env production`
  - `wrangler secret put EMAIL_WEBHOOK_SECRET --env production` (must match Vercel Production)
- [ ] Verify `[env.preview.vars].MAIL_DOMAIN` and `[env.production.vars].MAIL_DOMAIN` in
      `workers/email-ingress/wrangler.toml` match Vercel's `MAIL_DOMAIN` for each environment.
      Replace the `preview.example.com` placeholder with your approved preview mail domain before
      deploying preview.

### Google OAuth & Owner Security

- [ ] Configure the Google OAuth consent screen and authorized redirect URIs (`/api/auth/callback/google`)
      for local, preview, and production origins.
- [ ] **Mandatory MFA:** Confirm multi-factor authentication (2-Step Verification / passkey /
      hardware key) is enabled and enforced on the owner's Google account (`PLAN.md` §3).
- [ ] Confirm Google sign-in is only used for app authentication (does not issue Gmail mailboxes).

### Cloudflare Turnstile

- [ ] Create real Turnstile widget(s) in Cloudflare scoped to the preview and production hostnames
      (do not ship Cloudflare's always-pass dummy keys `1x00000000000000000000AA` /
      `1x0000000000000000000000000000000AA`).
- [ ] Confirm invite-request rate limiting still applies independently when Turnstile passes.

### `CRON_SECRET` & Vercel Hobby Daily Cron Verification

- [ ] Generate a distinct `CRON_SECRET` per environment containing **at least 16 alphanumeric
      characters** (for example `openssl rand -hex 24`, which outputs 48 hex characters).
- [ ] Verify `vercel.json` configures the single daily cron (`0 3 * * *`) hitting
      `/api/cron/housekeeping`, and verify Vercel Hobby's current cron scheduling rules and
      execution limits before deployment.
- [ ] Confirm in Vercel logs/response that scheduled calls authenticate via
      `Authorization: Bearer <CRON_SECRET>`, reject unauthorized requests, remove expired invite
      requests (>30d), audit events (>90d), expired invite codes, expired webhook nonces, and stale
      rate-limit buckets, and **never delete inbox messages**.
- [ ] **UI disclosure gate:** Do **not** claim exact 30-day invite-request or 90-day audit-event
      deletion deadlines in user-facing UI until live daily cron execution is verified (or an
      equivalent automated cleanup path is running).

---

## 4. Cloudflare Worker Verification & Preview-Domain End-to-End Mail Test

Always validate locally first, then on a preview/test domain, before routing your production `MAIL_DOMAIN`.

### Local & Dry-Run Checks

- [ ] Run `pnpm test:worker` and confirm all Worker tests pass.
- [ ] Run `pnpm --filter @persistent-mail/email-ingress exec wrangler deploy --dry-run` (and repeat
      with `--env preview` / `--env production` once env vars are finalized).
- [ ] Run synthetic local ingestion tests (`pnpm dev:send-email`) against your local dev server
      using test credentials and synthetic fixtures (no real secrets or live mail).

### Real Worker CPU & Limit Verification

- [ ] Measure **actual Cloudflare Worker CPU time** on a real preview invocation with a near-`2 MiB`
      raw email payload against the **10 ms Workers Free CPU limit** (reading the bounded buffer,
      SHA-256 digest, HMAC-SHA-256 signing, and POST without MIME parsing).
- [ ] If CPU time approaches or exceeds 10 ms, **lower `MAX_RAW_EMAIL_BYTES`** in both the Worker
      and Vercel configs rather than adding MIME parsing or assuming a paid plan.
- [ ] Confirm raw messages larger than `MAX_RAW_EMAIL_BYTES` (up to Cloudflare's 25 MiB platform
      limit) are rejected without truncation.

### Real Sender & Security Tests (Preview Domain)

- [ ] Send real test emails from major providers (e.g., **Gmail**, **Outlook**, **Fastmail**) to an
      active preview inbox and confirm delivery, formatting, and header display.
- [ ] Inspect raw headers and verify the app parses authentication summary results (`SPF`, `DKIM`,
      `DMARC`) strictly from the **topmost** `Authentication-Results` header written by
      `mx.cloudflare.net` per Cloudflare's documented ordering — and never uses those values for
      authorization or trust decisions.
- [ ] Send multipart HTML + attachment test fixtures: confirm scripts, forms, event handlers,
      remote images, remote styles, and active content are blocked, and only attachment metadata
      (filename, media type, size) is stored.
- [ ] Verify negative webhook checks: invalid HMAC signature, stale timestamp, replayed nonce,
      oversized body (> `MAX_RAW_EMAIL_BYTES`), unknown or deleted recipient, malformed request, and
      non-POST HTTP method.
- [ ] **Verify 4xx retry on webhook outage:** Temporarily simulate a webhook/database outage (or
      quota pause at 90% write threshold) and confirm the Worker does **not** return SMTP success
      and triggers a retryable failure (4xx SMTP retry from sender) so uncommitted messages are
      never silently dropped. Re-delivery after commit is accepted as at-least-once.

---

## 5. Free-Tier Limits & Cost Guardrails

All quotas below reflect documented free tiers at planning time (`PLAN.md` §6) and **must be
rechecked** against primary provider docs before launch. This is a best-effort personal project
with no uptime/delivery SLA and no hidden paid overages.

| Provider                                                                              | Current Documented Free Limits                          | Project Guardrails & Notes                                                                                                                                                                                                                                                 |
| ------------------------------------------------------------------------------------- | ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [Neon Postgres Free](https://neon.com/docs/introduction/plans)                        | 100 CU-hours, 1 GB storage, 5 GB public transfer/egress | Stop provisioning new accounts/inboxes at **75%** (`QUOTA_PROVISIONING_STOP_PCT`); pause inbound message writes at **90%** (`QUOTA_WRITE_PAUSE_PCT`) and return retryable failures rather than silently dropping mail. User exports and deletion are the remediation path. |
| [Vercel Hobby](https://vercel.com/docs/plans/hobby)                                   | Personal, **non-commercial** use only                   | Verify non-commercial eligibility and current daily Cron Job limits/timing windows before launch.                                                                                                                                                                          |
| [Cloudflare Workers Free](https://developers.cloudflare.com/workers/platform/limits/) | 100,000 requests/day, **10 ms CPU** per invocation      | Keep MIME parsing out of the Worker; measure ~2 MiB payload CPU time and lower `MAX_RAW_EMAIL_BYTES` if needed. Email Routing platform cap is 25 MiB vs app's 2 MiB cap.                                                                                                   |

- [ ] Confirm operator dashboard displays live database usage and quota alerts cleanly.
- [ ] Confirm billing alerts / spending caps are set so unexpected usage cannot trigger hidden paid
      overages.

---

## 6. Rollback & Owner Handoff Checklist

### Emergency Rollback Plan

- [ ] **Stop inbound mail immediately:** Disable the Email Routing rule / Worker binding on the
      receiving domain in Cloudflare.
- [ ] **Revert DNS if needed:** Restore previous `MX` / `TXT` / nameserver records from the offline
      snapshot taken in Section 1.
- [ ] **Rotate compromised secrets:** Rotate `EMAIL_WEBHOOK_SECRET` (both Worker and Vercel),
      `AUTH_SECRET`, `CRON_SECRET`, `AUTH_GOOGLE_SECRET`, and `TURNSTILE_SECRET_KEY` as needed.
- [ ] **Pause writes without data loss:** Lower `QUOTA_WRITE_PAUSE_PCT` or disable the webhook if
      needed during investigation; preserve `audit_events` and never dump message bodies or secrets
      into logs or tickets.

### Final Owner Sign-Off

- [ ] Any existing apex website and email records verified intact from snapshot
- [ ] Subdomain catch-all caveat resolved (Option 1 verified, Option 2 dedicated apex chosen, or
      Option 3 separately approved and designed)
- [ ] Preview and production isolated (Neon branches, Vercel envs, Worker secrets, Turnstile keys)
- [ ] `DEV_AUTH_BYPASS` confirmed absent/`false` in both Vercel Preview and Production
- [ ] Owner Google account protected with mandatory MFA
- [ ] `CRON_SECRET` generated (>= 16 alphanumeric chars) and daily cron verified live before
      advertising exact 30d/90d deletion deadlines
- [ ] Worker CPU measured under 10 ms on ~2 MiB email (or `MAX_RAW_EMAIL_BYTES` lowered)
- [ ] Real senders (Gmail, Outlook, Fastmail) and topmost `Authentication-Results` (`mx.cloudflare.net`) verified on preview domain
- [ ] Retryable 4xx failure confirmed during simulated webhook outage
- [ ] Owner inspection disclosure and audit logging confirmed visible to users
- [ ] Non-commercial Vercel Hobby eligibility and free-tier limits rechecked
