# Historical Blueprint — Superseded

> **Do not use this file as the active implementation specification.** It contains early ideas and provider-limit claims that may be outdated or conflict with the approved architecture. The canonical product and implementation specification is [`PLAN.md`](PLAN.md); coding-agent instructions are in [`AGENTS.md`](AGENTS.md), and the human-facing overview is in [`README.md`](README.md). When any detail in this historical blueprint conflicts with those files, follow `PLAN.md`.

# Persistent Mail (Working Title)

An open-source, zero-cost, self-hostable **persistent email alias and OTP inbox** built for privacy-conscious developers and everyday users. Unlike disposable 10-minute temp-mail services that wipe inboxes on a timer, addresses generated here **never expire by time**, allowing users to receive verification codes, magic links, and transactional emails across any browser for years.

---

## 1. Core Design Philosophy
- **Zero Time-Based Expiration:** No 10-minute countdowns, no 24-hour TTLs, and no scheduled cron jobs wiping old verification emails.
- **Browser-Agnostic Persistence:** Built to survive hardened browsers (such as LibreWolf with strict cookie/storage clearing on exit). Inbox recovery relies on cryptographically unguessable bookmark URLs, optional PINs, or optional Clerk accounts rather than fragile `localStorage`.
- **Private Custom Domain Isolation:** Operates on a dedicated subdomain (e.g., `in.yourdomain.com.np`) routed through Cloudflare DNS. This protects the root apex domain's reputation and avoids public disposable-mail blocklists.
- **Zero-Cost by Design:** Every architectural boundary is engineered around the hard limits of free tiers (CPU time, compute-hours, storage, and payload sizes) rather than assuming paid infrastructure.

---

## 2. Tech Stack & Verified Free-Tier Budget Envelope

| Layer | Technology | Role | Free-Tier Ceiling (Hard Constraints) |
| :--- | :--- | :--- | :--- |
| **Web App & API** | Next.js (App Router) + TypeScript + Tailwind CSS | Minimal, Apple HIG-inspired UI and serverless API routes | Vercel Hobby: 1M invocations/mo, 100 GB bandwidth, 4 hrs Active CPU, 4.5 MB request body limit, 2 GB RAM / 1 vCPU, non-commercial use |
| **Inbound SMTP Ingress** | Cloudflare Email Routing + Cloudflare Email Worker | Catch-all SMTP receiver (`*@in.yourdomain.com.np`) | Unlimited inbound routing, 25 MiB max raw message, 100,000 Worker requests/day, **10 ms CPU time/request** |
| **MIME Parsing** | `postal-mime` (Worker) + Node sanitizer (Vercel) | Lightweight header/text extraction at edge; heavy HTML sanitization in Node | Split architecture avoids Worker `EXCEEDED_CPU` errors |
| **Primary Database** | Neon DB (`neon.tech` PostgreSQL) | Permanent storage for provisioned inboxes and emails | 1 GB storage/project, **100 CU-hours/mo** compute (autosuspends after 5 min idle), 5 GB egress/mo |
| **Authentication (Optional)** | Clerk (Hobby Plan) | Optional synced dashboard to claim and organize multiple inboxes across devices | 50,000 Monthly Retained Users (MRU), custom domain, up to 3 social logins, fixed 7-day session lifetime, no MFA/passkeys |
| **Abuse Prevention** | Cloudflare Turnstile + Route Rate Limiting | Blocks automated inbox creation and brute-force PIN attempts | Unlimited Turnstile challenges on Free |
| **CI/CD** | GitHub Actions + Vercel Git Integration + Wrangler | Lint, type-check, test, preview branches, and automated Worker/Web deploys | GitHub Actions free tier for public repositories |

---

## 3. System Architecture & Data Flows

### A. DNS & Subdomain Strategy (`.com.np` Compatible)
- Point the `.com.np` domain's nameservers at `register.com.np` to **Cloudflare DNS**.
- **Do not bind the catch-all to the root apex** (`@yourdomain.com.np`). Configure Cloudflare Email Routing on a dedicated subdomain (e.g., `in.yourdomain.com.np` or `box.yourdomain.com.np`) so the root domain remains clean for personal email, portfolio hosting, and strict SPF/DMARC policies.

### B. End-to-End Architecture

```text
[1. PROVISIONING FLOW]
Browser (Any Browser / LibreWolf)
   │  POST /api/inboxes (+ Cloudflare Turnstile token)
   ▼
Next.js API (Vercel)
   ├── Generates random address (e.g. k8m2p9x4@in.yourdomain.com.np)
   ├── Generates 256-bit secret Capability Token (returned ONCE in URL)
   ├── Stores SHA-256(token) + optional PIN hash in Neon DB
   └── Returns bookmarkable URL: /i/<capability_token>

[2. INBOUND EMAIL FLOW]
External Sender (SaaS / Auth / OTP)
   │  SMTP Port 25 -> MX records on in.yourdomain.com.np
   ▼
Cloudflare Email Routing (Catch-All -> Email Worker)
   ▼
Cloudflare Email Worker (Ultra-Thin, < 10 ms CPU)
   ├── Hard raw size check (drops/truncates > 2 MB before full parse)
   ├── Runs postal-mime with attachment payloads discarded (keeps metadata only)
   ├── Builds bounded JSON payload (< 512 KB, safely under Vercel's 4.5 MB limit)
   ├── Signs body + timestamp with HMAC-SHA256 (replay protection)
   └── POST -> https://app.yourdomain.com.np/api/webhooks/email
   ▼
Next.js Webhook Route (Vercel Node.js Runtime, 2 GB RAM)
   ├── Verifies HMAC-SHA256 signature & timestamp skew (<= 5 min)
   ├── PROVISIONED-INBOX GATE: Checks if recipient exists in `inboxes` table
   │     └── If not found -> silently return 200 OK (drops catch-all spam)
   ├── Sanitizes HTML, strips tracking pixels/scripts, extracts OTP & magic links
   ├── Enforces per-inbox ring buffer (e.g., retains latest 50 messages per inbox)
   └── Inserts permanently into Neon DB

[3. READ & REFRESH FLOW (CU-HOUR SAFE)]
Browser (/i/<capability_token> OR Clerk /dashboard)
   ├── Initial SSR / GET load fetches messages from Neon DB
   ├── Optional PIN verification gate (if user set a PIN)
   ├── "Listen for New Mail" Burst Mode: polls every 5s for 90s max, then STOPS
   └── Manual "Refresh" button (keeps Neon DB asleep > 95% of the day)
```

---

## 4. Security, Privacy & Storage Longevity Architecture

### Security & Anti-Abuse Controls
1. **Capability URLs (No Enumerable Slugs):** Never expose inbox contents at `/inbox/alice` or `/inbox/x9k2m`. The public email local-part (`k8m2p9x4@in.yourdomain.com.np`) is strictly for receiving mail. Reading that inbox requires a 256-bit cryptographically random capability token (`/i/<token>`) whose SHA-256 digest is stored in Neon DB. Knowing someone's email address does not grant read access.
2. **Optional PIN / Passphrase Lock:** Users who worry about browser history exposure can attach a PIN/passphrase (hashed with Argon2id/scrypt) that issues an HttpOnly, SameSite=Strict short-lived session cookie upon unlock.
3. **Provisioned-Inbox Gate:** Inbound emails addressed to uncreated addresses on the catch-all subdomain are rejected before touching storage writes. This stops spammers from exhausting Neon's 1 GB quota.
4. **Signed Webhook with Replay Protection:** Every Worker-to-Vercel POST carries `X-Signature` (HMAC-SHA256 over `timestamp + "." + rawBody`) and `X-Timestamp`. Requests older than 5 minutes or with invalid signatures fail with `401 Unauthorized`.
5. **Zero-Trust HTML Rendering:**
   - Server-side HTML sanitization removes `<script>`, `<style>` exfiltration, event handlers, forms, and external image URLs.
   - Rendered inside `<iframe sandbox="" srcDoc={...} />` (no `allow-scripts`, no `allow-same-origin`).
   - External images and 1x1 tracking pixels are blocked by default, with an explicit opt-in "Load external images" toggle.

### Keeping Emails for Years Inside 1 GB (No Time-Based Deletion)
- **Zero Binary Attachment Storage:** Attachments are dropped in the Cloudflare Worker; only `{ filename, mimeType, sizeBytes }` metadata is stored.
- **Payload Truncation Ceiling:** Plain-text and sanitized HTML bodies are capped per message (e.g., max 100 KB HTML / 50 KB text) so bloated marketing newsletters cannot eat megabytes of Postgres space.
- **Per-Inbox FIFO Ring Buffer (Count-Based, Not Time-Based):** Instead of deleting emails after 7 days, each inbox retains its latest **N messages** (e.g., 50 messages). A verification email received 3 years ago stays intact indefinitely unless that specific inbox receives 50+ newer messages.
- **Self-Hoster Access Modes:** Configurable via environment variable (`APP_ACCESS_MODE=public | invite_only | clerk_only`) so the same open-source repo can run publicly or locked down strictly for personal use.

---

## 5. Features: What WILL Happen vs. What WON'T Happen

### Planned Features (What WILL Happen)
1. **One-Click Persistent Address Generation:** Generates a random address on the custom subdomain with a bookmarkable capability URL.
2. **Instant OTP & Magic Link Highlighting:** Extracts 4 to 8 digit verification codes and primary verification URLs, surfacing them in a one-click copy bar above the email body.
3. **Cross-Browser Recovery Without Cookies:** Copy URL + optional PIN to reopen the exact inbox on any device or hardened browser years later.
4. **Optional Clerk Account Dashboard:** Users can sign in to claim existing anonymous inboxes (by proving possession of the capability token + PIN), rename/label them (e.g., "GitHub Alt", "Cursor Trial"), and manage all addresses from one dashboard.
5. **On-Demand Burst Refresh ("Waiting for OTP"):** Clicking "Check / Wait for Code" polls briefly (e.g., 90 seconds) and automatically stops to preserve Neon CU-hours and Vercel invocations.
6. **Raw Headers & Plain-Text Inspection:** Toggle between Sanitized Preview, Plain Text, and Safe Headers (Sender, SPF/DKIM status if available, Timestamp).
7. **Inbox Export & Manual Delete:** Users can manually delete individual messages or export an inbox as JSON/Markdown anytime.
8. **Minimal Editorial UI:** High-contrast light/dark themes, keyboard shortcuts (`R` to refresh, `C` to copy address/OTP), zero clutter.

### Non-Goals (What WON'T Happen)
1. **No Outbound Email Sending / Replies:** Strictly a receive-only inbox. Sending introduces spam liability, domain blacklisting, and Cloudflare paid-plan requirements for unverified recipients.
2. **No Time-Based Auto-Deletion:** No TTL cron jobs or expiry timers.
3. **No Attachment Hosting:** No PDF, image, or ZIP file storage (no R2/S3 blob bloat in MVP).
4. **No Continuous 24/7 WebSockets or Background Polling:** Incompatible with Vercel Hobby serverless constraints and Neon's 100 CU-hour autosuspend model.
5. **No Guarantee for High-Stakes Accounts:** Explicitly documented in the UI as unsuitable for banking, government IDs, or primary recovery accounts.
6. **No Public Unauthenticated Bulk API:** Prevents abuse as an automated signup farm.

---

## 6. Strengths vs. Honest Limitations

### Strengths
- **High Signup Acceptance Rate:** A private `.com.np` (or custom) subdomain routed via Cloudflare bypasses almost all public disposable-email blocklists (`disposable-email-domains`).
- **Predictable $0 Operating Cost:** Engineered specifically to respect Neon CU-hours, Neon 1 GB storage, Cloudflare 10 ms CPU, and Vercel Hobby invocation budgets.
- **True Open-Source Forkability:** Anyone with a domain can fork, set environment variables, and run their own sovereign persistent inbox in under 15 minutes.
- **Privacy-Hardened by Default:** Sandboxed iframes, blocked tracking pixels, hashed capability tokens, and LibreWolf compatibility.

### Honest Limitations & Built-In Mitigations

| Limitation | Root Cause | Mitigation Built Into Architecture |
| :--- | :--- | :--- |
| **Neon 100 CU-Hours Suspension Risk** | Any active query prevents 5-minute autosuspend; leaving tabs polling burns monthly CU-hours and pauses the DB until next month. | No continuous polling. Use manual refresh + 90-second auto-expiring burst polling only when actively waiting for a code. |
| **Cloudflare Worker 10 ms CPU Timeout** | Heavy MIME parsing or DOM sanitization on complex newsletters crashes the Worker with `EXCEEDED_CPU`. | Reject/truncate huge raw emails early in the Worker, strip attachments, and perform HTML sanitization on Vercel's Node.js runtime. |
| **Vercel Hobby Hard Caps & Non-Commercial Rule** | Vercel Hobby is strictly for personal/non-commercial projects and hard-pauses on exceeding 100 GB transfer, 1M invocations, or 4 hrs Active CPU. | Keep the project strictly non-commercial/open-source; use lightweight API responses, no heavy middleware on static assets, and burst-only polling. |
| **Neon 1 GB Storage Ceiling** | Never deleting old emails eventually accumulates storage if opened to the public. | Provisioned-Inbox Gate + attachment stripping + body truncation + per-inbox FIFO cap (50 messages) + optional `clerk_only` mode. |
| **Neon Cold-Start Latency (~0.5–1.5s)** | First request after 5 minutes idle must wake Postgres compute. | Show clean skeleton loaders on UI open; configure generous retry/timeout (e.g., 10s with 1 retry) on the Cloudflare Worker webhook POST so cold starts never drop inbound emails. |
| **Clerk Hobby Session & MFA Limits** | Clerk Hobby enforces a fixed 7-day session lifetime and excludes MFA/passkeys. | Acceptable for an optional convenience dashboard; sensitive users can rely on capability URLs + PINs stored in their password manager (e.g., Bitwarden). |
| **Rare Strict Domain Blocks** | A few strict platforms reject newly configured MX domains or specific ccTLDs. | Subdomain routing allows swapping or adding backup custom domains (Cloudflare supports up to 30 domains/subdomains per zone) without changing the app core. |

---

## 7. CI/CD Pipeline & Deployment Workflow

### 1. Continuous Integration (`.github/workflows/ci.yml`)
Triggered on all PRs and pushes to `main`:
- Dependency install with frozen lockfile (`pnpm install --frozen-lockfile`)
- Static analysis: ESLint, Prettier check, and TypeScript strict check (`tsc --noEmit`)
- Unit tests (Vitest):
  - OTP & magic-link extraction corpus (testing tricky edge cases: years like `2026`, phone numbers, hex colors vs. real OTPs)
  - HTML sanitizer & tracking-pixel stripping security tests
  - HMAC-SHA256 webhook signature verification and replay-window tests
- Production build verification (`next build`) and Worker dry-run bundle check (`wrangler deploy --dry-run`)

### 2. Web App Deployment (Vercel Git Integration + Neon Branching)
- **Pull Requests:** Vercel creates Preview Deployments; optionally paired with **Neon Preview Branches** (via Neon Vercel Integration, up to 10 branches on Free) so PRs never touch production data.
- **Merge to `main`:** Automatic Production Deployment on Vercel.

### 3. Cloudflare Email Worker CD (`.github/workflows/deploy-worker.yml`)
- Triggered only on pushes to `main` modifying `workers/email-ingress/**` or `packages/shared/**`.
- Deploys via `cloudflare/wrangler-action` using `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` GitHub Secrets.

### 4. Environment & Secrets Separation
- **Vercel (Production & Preview):**
  - `DATABASE_URL` (Neon pooled connection string)
  - `CLERK_SECRET_KEY`, `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`
  - `EMAIL_WEBHOOK_SECRET` (shared 256-bit HMAC secret)
  - `TURNSTILE_SECRET_KEY`, `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
  - `MAIL_DOMAIN` (e.g., `in.yourdomain.com.np`)
  - `APP_ACCESS_MODE` (`public` | `invite_only` | `clerk_only`)
  - `MAX_MESSAGES_PER_INBOX` (default: `50`)
- **Cloudflare Worker Secrets (via `wrangler secret put`):**
  - `WEBHOOK_URL`
  - `EMAIL_WEBHOOK_SECRET`

---

## 8. Suggested Repository Structure

```text
.
├── .github/
│   └── workflows/
│       ├── ci.yml                      # Lint, type-check, unit tests, build checks
│       └── deploy-worker.yml           # Auto-deploy Cloudflare Email Worker
├── packages/
│   └── shared/                         # Shared Zod schemas & HMAC signing helpers
│       ├── webhook-contract.ts         # Typed payload between Worker & Vercel
│       └── hmac.ts                     # Web Crypto HMAC-SHA256 sign/verify
├── workers/
│   └── email-ingress/
│       ├── wrangler.toml
│       └── src/
│           └── index.ts                # Thin Email Worker (size gate, postal-mime, POST + retry)
├── app/
│   ├── (marketing)/page.tsx            # Minimal landing + instant inbox generator
│   ├── i/[token]/page.tsx              # Capability-URL persistent inbox viewer
│   ├── dashboard/page.tsx              # Optional Clerk-authenticated inbox manager
│   └── api/
│       ├── inboxes/
│       │   ├── route.ts                # Provision new inbox (Turnstile protected)
│       │   ├── claim/route.ts          # Claim anonymous inbox into Clerk account
│       │   └── unlock/route.ts         # Verify optional PIN & issue HttpOnly session
│       ├── messages/route.ts           # Fetch/refresh messages (authorized via token/session)
│       └── webhooks/email/route.ts     # Signed ingress from Cloudflare Worker
├── components/
│   ├── InboxBar.tsx                    # Copy address, burst-poll timer, manual refresh
│   ├── OtpHighlightCard.tsx            # Extracted OTP & magic link quick-copy banner
│   ├── EmailList.tsx
│   ├── EmailViewer.tsx                 # Sandboxed iframe + opt-in external images
│   └── TurnstileGate.tsx
└── lib/
    ├── db.ts                           # Neon serverless Postgres client
    ├── crypto.ts                       # Token hashing (SHA-256) & PIN hashing
    ├── otp-extractor.ts                # Heuristic OTP & magic-link parser
    └── html-sanitizer.ts               # XSS + tracking-pixel scrubber
```

---

## 9. Next-Step Handoff: Gaps for ChatGPT to Finalize Before Coding
When uploading this README to ChatGPT, ask it to design the following concrete specs before opening Google Antigravity IDE:

1. **Neon PostgreSQL Schema & Indexing:** Exact tables (`inboxes`, `messages`, `rate_limits` or audit logs), foreign keys, indexes on `address` (unique, lowercase normalized) and `token_hash`, plus the exact SQL query/transaction for atomic per-inbox FIFO capping (keeping the latest 50 rows).
2. **Worker Retry & Cold-Start Resilience:** Exact timeout, backoff, and error-handling strategy in `workers/email-ingress/src/index.ts` so a 1.5s Neon cold start never drops a critical OTP email, while respecting Cloudflare's 10 ms CPU budget (I/O wait does not count toward CPU time).
3. **Capability Token + PIN + Clerk Ownership State Machine:** Exact authorization rules when an inbox is (a) anonymous unlocked, (b) anonymous PIN-locked, or (c) claimed by a Clerk user (including whether claiming rotates or revokes the old capability URL).
4. **HTML Sanitization & Tracking-Pixel Policy:** Exact `sanitize-html` / `DOMPurify` allowlist configuration and CSP headers for the sandboxed `<iframe>`, plus how to safely rewrite/strip `<img src>` until the user clicks "Load images."
5. **OTP & Magic-Link Extraction Specification:** High-precision regex and context-scoring heuristics that separate real verification codes from dates, zip codes, order IDs, and CSS hex values.
