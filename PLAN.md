# Persistent Mail — Product and Architecture Plan

## 1. Purpose and product promise

Persistent Mail is a receive-only email alias and inbox service for one person: its owner. The owner can keep an address for a long time and read incoming messages across devices by signing back into their account.

**Owner decision, 2026-12-28 — personal mode.** The original plan allowed the owner plus up to 9 invited accounts. The owner replaced that with a single-user deployment: 1 account, 30 active inboxes (raised from 15 the same day), a 180-day session that renews while in use, no invite flow, and no Turnstile. The invite tables, services, and owner-side routes remain in the repository but nothing public reaches them. Restoring multi-user access needs a new owner decision.

The service is private and owner-only. It is not an unlimited public service, is not guaranteed to remain free, and has no uptime or delivery SLA. The owner can inspect all messages, and the sign-in page and privacy notice say so.

### Explicit boundaries

- No outbound sending, replying, or forwarding from the app.
- No attachments stored or served. Store attachment filename, media type, and size metadata only.
- No time-based expiration of active addresses or retained messages.
- No promise that a third-party website accepts an address. Do not evade website blocks, provision Gmail accounts, rotate domains to evade blocklists, or disguise the service's identity.
- No banking, government, primary recovery, or other high-stakes account recommendation.
- No continuous background polling. Provide manual refresh and a user-triggered short wait mode.

## 2. Launch defaults and operating limits

These are the initial MVP defaults. Keep limits configurable where useful, but do not silently remove them.

| Area | MVP decision |
| --- | --- |
| Audience | Owner only (1 account) |
| Inbox count | Up to 30 active inboxes |
| Session | 180 days, renewed about once a day while the app is in use (`SESSION_MAX_AGE_DAYS`, 1–365) |
| Inbox address | A name the owner chooses (2–64 characters), or a random 26-character Base32 local part with 128 bits of CSPRNG entropy |
| Address lifetime | No time expiry; stays reserved after deletion and is never reassigned |
| Message retention | Newest 100 messages per inbox; the 101st evicts the oldest |
| Message body | At most 64 KiB combined text plus sanitized HTML after parsing |
| Raw inbound message | Reject over 2 MiB; do not truncate MIME data |
| Attachments | Never persist or expose attachment contents; retain metadata only |
| Invites | Disabled; the public request and redeem endpoints return 404 |
| Local deployment | Best effort on free tiers; pause new creation before database storage is exhausted |

The 30-inbox maximum bounds worst-case retained body content to about 188 MiB before database indexes and row overhead. Track actual Neon storage; caps do not guarantee that a provider's total quota will never be reached.

## 3. User and administrator flows

### Account sign-in

Use Google OAuth for app identity, through the currently supported Auth.js integration for Next.js. Google sign-in is only an authentication method; it does not issue the app's generated email address or make that address a Gmail mailbox. Require the owner to secure the Google account with MFA.

The owner identity is configured as an allowlisted email in server-side configuration (`OWNER_EMAIL`). The first sign-in with that verified email creates the owner account; every other account is rejected and nothing is stored for it. There is no invite flow: the landing page has no request form, `/onboarding` redirects, and the public invite endpoints return 404.

Sessions last 180 days by default. Signed-in pages call the Auth.js session endpoint about once a day, which re-issues the cookie for another full period, so a device signs out only after 180 days without use or an explicit sign-out. Sessions are signed tokens with no server-side revocation list: rotating `AUTH_SECRET` signs out every device.

### Owner access and privacy

The owner can manage the account and inboxes and read any message. Disclose this on the sign-in page and in the privacy notice. Log owner reads, exports, deletions, and account changes, with actor, target, action, and timestamp. Do not log message bodies or secret values.

The owner control panel may only be linked in the owner's signed-in UI, but every route and API operation must enforce the owner role on the server. A hidden or unusual URL is not an authorization control.

## 4. Architecture and data flow

### Stack

- Next.js App Router, TypeScript, and server-rendered UI on Vercel Hobby for this non-commercial, private deployment.
- Cloudflare DNS and Email Routing on a dedicated mail subdomain; Cloudflare Email Worker for SMTP ingress.
- Neon Postgres as the only persistent application store.
- Auth.js Google OAuth for sign-in; Turnstile is not required in personal mode.
- Use the current compatible versions and verify their official documentation when implementation begins. Do not treat any free-tier allowance as permanent.

### Mail domain and DNS

Use `mail.example.com` as a neutral placeholder receiving domain until the owner selects a dedicated non-personal domain. Before changing DNS, confirm the domain's current authoritative nameservers, existing apex website records, existing MX records, and whether Cloudflare Email Routing supports the selected domain configuration (note: native catch-all rules apply to apex domains). Preserve apex records and existing email service if sharing a zone. Do not change DNS as part of local code work.

The `.np` registry describes `.np` registrations as free, but registration cost does not confirm nameserver delegation, Cloudflare onboarding, or mail delivery. [Registry FAQ](https://register.com.np/FAQs/), [DNS configuration guidance](https://register.com.np/how-to-apply-dns)

### Provisioning

1. The signed-in owner requests an inbox. Enforce the per-account and global caps in the database transaction.
2. The owner may choose the local part: 2–64 lowercase letters, digits, dots, hyphens, or underscores, starting and ending with a letter or digit, with no consecutive dots. Input is trimmed and lowercased. `hi`, `postmaster`, `abuse`, and `mailer-daemon` are reserved. Insert once; a name that is active or was ever deleted fails with `409 ADDRESS_ALREADY_TAKEN`. Chosen names are guessable, so expect more unsolicited mail than on random addresses.
3. Without a chosen name, generate a lowercase local part from 128 random bits. Insert it under a database uniqueness constraint. On collision, generate a new value and retry a bounded number of times.
4. Associate the inbox with the account. Do not expose a bearer capability URL as the primary authorization method.
5. On deletion, mark the inbox deleted and retain its address tombstone. Incoming mail for deleted or unknown addresses is dropped or rejected without creating storage.

### Inbound email

1. Cloudflare receives email for the configured domain and invokes the Email Worker. Cloudflare's email handler has a 25 MiB platform limit, but this application accepts at most 2 MiB.
2. The Worker checks envelope recipient and raw size, does not run MIME parsing, and forwards the raw message to the Vercel webhook. If the raw message exceeds 2 MiB, reject it; do not truncate it into an invalid MIME message.
3. The Worker reads at most the configured 2 MiB once into a bounded buffer, computes the raw-body digest, signs the timestamp, request nonce, envelope metadata, and digest with HMAC-SHA-256, then posts it. Store and reject used nonces for the replay window; compare signatures in constant time. Measure this work against Cloudflare's 10 ms CPU allowance; if it exceeds the budget, lower the raw-message cap rather than adding MIME parsing or assuming a paid limit.
4. The Vercel Node route verifies the signature, timestamp, nonce, payload size, and recipient. Look up the exact normalized recipient and stop before message writes if it is unknown or deleted. Parse MIME with a maintained parser. Discard attachment bytes and normalize headers. Display Cloudflare-reported SPF/DKIM/DMARC results only when parsed from the raw header sequence according to Cloudflare's documented ordering; never use those values to authorize a user or trust an email's links.
5. Sanitize HTML with an allowlist. Strip scripts, forms, event handlers, remote styles, remote images, and active content. Block external images by default with no “load images” feature in MVP. Allow only safe link schemes such as HTTPS and mailto; never auto-navigate or auto-open links. Store text and sanitized HTML with a combined 64 KiB cap; extract OTP/link candidates from the parsed message before storage truncation.
6. In one database transaction, record the nonce, lock the inbox row, insert the message, and delete messages beyond the newest 100, ordered by `(received_at DESC, id DESC)`. Return success only after the transaction commits. The Worker returns successful SMTP handling only after it receives the webhook success response.
7. On temporary database or webhook failure, fail the Email Worker invocation so the sender can retry. Design for at-least-once delivery. A timestamp/HMAC does not prevent a captured request replay by itself, and email senders may retry after an uncertain response. Do not claim exactly-once delivery; duplicate messages may be visible where no stable delivery identifier exists.

Cloudflare Workers Free currently lists 100,000 requests/day and 10 ms CPU per invocation, so full MIME parsing in the Worker is not an acceptable dependency. Verify limits and runtime behavior during implementation. [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Email Worker retry guidance](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/)

#### Production routing: `mailto-router`

**Settled 2026-12-28.** The production domain's catch-all Email Worker is `mailto-router` ([`workers/mailto-router/worker.js`](workers/mailto-router/worker.js)), a single file with no imports so it can be pasted into the Cloudflare dashboard. It follows the contract and failure behavior above and routes each message in this order:

1. **Personal forward.** Mail to `@FORWARD_SUBDOMAIN` goes to `PERSONAL_FORWARD_EMAIL`. This existing rule runs first and does not depend on the webhook settings.
2. **Persistent Mail.** Mail to `@MAIL_DOMAIN` whose local part passes the address-name rules and is not reserved goes to the signed webhook. The webhook decides whether the inbox exists: 404 for an unknown or deleted address becomes a permanent rejection. This covers custom and random addresses alike. Reserved and invalid names are rejected without calling the webhook.
3. **Fallback.** Everything else is rejected with `Address does not exist`.

Temporary webhook failures, bad credentials, and missing settings fail the invocation so the sender retries; they never bounce mail permanently. Redirects are not followed, so `WEBHOOK_URL` must be the final URL.

Worker settings: `MAIL_DOMAIN`, `WEBHOOK_URL`, and `EMAIL_WEBHOOK_SECRET` are required. `FORWARD_SUBDOMAIN` and `PERSONAL_FORWARD_EMAIL` are optional and must be set together. `MAX_RAW_EMAIL_BYTES` is optional (default 2 MiB). Keep every real value in Cloudflare, never in the repository.

Reserved names such as `hi` rely on their own Cloudflare routing rules, which take precedence over the catch-all. If a reserved name reaches this Worker, it is rejected. `workers/email-ingress` remains the alternative for a domain used only by Persistent Mail; attach one of the two to a domain, not both. Changing the live Worker requires explicit owner approval.

### Read, refresh, export, and deletion

- Inbox and message endpoints require a valid session and account ownership checks. Owner reads use a distinct audited path.
- Fetch a bounded page of messages and sanitize content on the server; do not return attachment bytes.
- Offer JSON and Markdown export, plus per-message and per-inbox deletion. Explain that deleted addresses are not reused.
- Offer "Clear messages" on an active inbox: after confirmation it permanently deletes every message in it, while the address stays active and keeps receiving mail. The owner-panel version is audit-logged.
- Provide manual refresh and an opt-in burst mode polling every 5 seconds for at most 90 seconds, then stop automatically.
- When either finds mail that arrived since the previous check, show an in-app message and, if the user has turned them on, play a chime and show a browser notification with the sender and subject. Both are off by default.
- **Background push (owner decision, 2026-12-28).** A device can opt in to Web Push notifications for new mail, which arrive even when the app is closed. There is still no background polling: storing a message triggers the push.
  - The push is sent with Next.js `after()`, once the message is committed and the webhook has answered. A slow, failed, or unschedulable push must never delay, fail, or repeat mail ingestion. Missing or invalid push keys only turn push off.
  - Each device gets one attempt with a 5-second deadline and no retry. A `404` or `410` removes the device. At most 10 devices per account and 20 pushes per 10 minutes; mail beyond that is stored without a notification.
  - Notifications show the sender and subject. A per-device "hide details" setting, off at first, replaces them with "New email" before anything leaves the server.
  - The server sends only to known push services over HTTPS: `fcm.googleapis.com`, `*.push.services.mozilla.com`, `*.push.apple.com`, and `*.notify.windows.com`. Log counts only, never senders, subjects, or device addresses.
  - Signing out turns push off on that device.
- Warn at 90 messages that the next incoming message will evict the oldest. Automatic eviction still occurs when the 101st message arrives, whether or not the user is online.

## 5. Database contract

Use migrations checked into the repository. Keep application access server-side; do not expose a direct database credential to the browser.

### Tables

The invite tables stay in the schema so personal mode needs no migration; nothing public writes to them.

- `users`: UUID primary key, OAuth provider subject (unique), normalized email (unique for this single-provider MVP), role (`owner` or `member`), status, created/updated timestamps.
- `invite_codes`: UUID, unique code hash, created-by owner ID, created/expiry/redeemed timestamps, redeemed user ID. Never store the raw invite code.
- `invite_requests`: UUID, contact method/value, optional bounded note, status, created/resolved timestamps. Delete every request 30 days after submission, whether resolved or pending.
- `inboxes`: UUID, owner user ID FK, lowercase local part (globally unique and never reused), status, created/deleted timestamps. Index owner and status.
- `messages`: UUID, inbox FK, received timestamp, sender, subject, normalized headers/authentication summary, text body, sanitized HTML, attachment metadata, OTP/link candidates. Index `(inbox_id, received_at DESC, id DESC)`.
- `webhook_nonces`: nonce primary key, timestamp/expiry, consumed timestamp. Prune expired rows opportunistically during webhook requests; messages themselves have no TTL.
- `rate_limits`: scope, HMAC-hashed client identifier or account ID, fixed-window start, count, expiry. Enforce limits with atomic upserts; do not store raw IP addresses.
- `push_subscriptions`: UUID, user FK (deleted with the user), unique HTTPS endpoint, `p256dh` and `auth` keys, `hide_details`, created/updated timestamps. Treat endpoints as private.
- `audit_events`: UUID, actor, action, target type/ID, timestamp, bounded metadata. Exclude message bodies, access tokens, invite codes, and secrets; retain audit events for 90 days.
- `service_state`: one locked singleton row used to enforce global account and inbox caps atomically.

Normalize address local parts to lowercase before insert and lookup. Enforce uniqueness in Postgres rather than relying on random probability; retry a random-address collision at most five times, then return a safe temporary error. Lock the singleton service-state row and owner row when creating accounts/inboxes so global and per-account caps remain correct under concurrency. Lock the inbox row before inserting and trimming messages so concurrent deliveries cannot exceed the retention cap.

Use these initial fixed-window limits: at most 30 inbox creation attempts per account per hour (with the 30-active-inbox cap still enforced); at most 10 exports per account per minute; at most 30 push registrations per account per hour; at most 20 push notifications per account per 10 minutes; at most 60 owner-panel mutations per minute. Expire rate-limit buckets after 48 hours and clean them in the daily housekeeping job.

## 6. Storage and provider limits

The Neon Free plan currently documents 100 CU-hours, 1 GB Postgres storage, and 5 GB public transfer per project. Compute or transfer exhaustion can suspend service; reaching the storage cap can cause writes to fail. Vercel Hobby is restricted to personal, non-commercial use. Cloudflare Workers Free has request and CPU limits. These are mutable provider limits and must be rechecked before deployment. [Neon plans](https://neon.com/docs/introduction/plans), [Vercel Hobby](https://vercel.com/docs/plans/hobby), [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

Implement admin-visible database usage and provider error status. Warn before storage approaches the cap. Stop provisioning at the configured account/inbox cap and when database usage reaches 75% of the current quota. At 90%, pause message writes with a clear operational alert and fail inbound processing so sender retry/bounce behavior is visible; never acknowledge a message that was not durably stored. User exports and deletion are the remediation path. Avoid hidden paid overages.

Use one protected daily Vercel schedule to remove invite requests older than 30 days, audit events older than 90 days, expired invite-code rows, expired webhook nonces, and stale rate-limit buckets. It must never delete inbox messages. Verify the current Vercel Hobby scheduling limits before choosing the implementation. If scheduled cleanup cannot run, do not claim an exact request/audit deletion deadline in the UI until an equivalent cleanup path is available.

## 7. Security, abuse, and rendering requirements

- Enforce OAuth session and role authorization in every server route; verify account ownership for every inbox and message query.
- Apply CSRF protections through the authentication framework, secure HttpOnly session cookies, same-site policy appropriate to OAuth callback flows, and no token-bearing URLs for inbox access.
- Validate request schemas and bounds. Rate-limit sign-in-sensitive operations, inbox creation, exports, and owner actions.
- Keep secrets in provider environment settings; separate preview and production secrets; never print secrets to logs.
- Treat sender, subject, headers, body, links, and filenames as untrusted. Use a safe HTML allowlist and sandboxed iframe without script or same-origin permissions. Set restrictive CSP and `Referrer-Policy: no-referrer`.
- Do not load remote images or styles. Do not auto-open verification links. Make OTP and link extraction user-controlled copy actions and label them heuristic.
- Cloudflare may authenticate/filter inbound sender mail before invoking the Worker. Test real senders; the product cannot promise acceptance or delivery for every sender or recipient site.

## 8. Implementation phases

1. **Repository foundation:** inspect repository, scaffold only what is absent, configure TypeScript, lint/format, environment validation, CI, and local development instructions.
2. **Database and identity:** migrations, Neon client, Google OAuth, owner allowlist, roles, and audit events.
3. **Inbox lifecycle:** custom and random address allocation, uniqueness/retry, account and global caps, listing, message paging, export, delete, and transactional 100-message FIFO retention.
4. **Mail ingress:** Worker, signed bounded webhook contract, nonce replay checks, MIME parse/sanitization, attachment metadata, storage limits, retry behavior, and test fixtures.
5. **Inbox interface:** generation, refresh/burst mode, safe email rendering, OTP/link candidates, theme/accessibility, and owner panel.
6. **Private deployment readiness:** preview configuration, protected daily housekeeping schedule, manual DNS checklist, secrets checklist, quota visibility, end-to-end mail verification, and owner handoff. Do not perform production DNS changes or deploy without explicit approval.

## 9. Verification and acceptance scenarios

Required checks before calling implementation complete:

- Concurrent creation never issues duplicate addresses; deleted addresses cannot be reissued; account and inbox caps are enforced under concurrency.
- Custom names are validated and normalized; reserved, active, and previously deleted names are rejected; an omitted name produces a random address.
- Only the configured owner can sign in; every other Google account is rejected, including any user row left over from invite mode. Owner access produces audit events.
- A push that fails, times out, or cannot be scheduled leaves the webhook response and the stored message unchanged. Endpoints outside the push allowlist and malformed keys are rejected with 400.
- `/api/invite-requests` and `/api/invites/redeem` return 404.
- The session lasts `SESSION_MAX_AGE_DAYS` and renews while the app is in use. A temporary database failure during renewal does not sign the owner out.
- At 100 messages, insertion of the 101st keeps exactly the newest 100. Export, delete, clear, and warning-at-90 behavior work. Clearing keeps the inbox active and never touches another inbox.
- Webhook rejects invalid signature, stale timestamp, replayed nonce, oversized body, unknown recipient, malformed request, and unauthorized method.
- Simulated webhook/database outage produces a retryable failure. Re-delivery after commit may produce a duplicate but cannot silently discard an uncommitted message.
- MIME fixtures cover plain text, HTML, multipart, malformed headers, attachment metadata, and 2 MiB boundary behavior.
- Sanitizer tests block scripts, event handlers, forms, remote image/style loads, and malicious links; safe text and basic formatting remain readable.
- OTP extraction fixtures include dates, phone numbers, postal codes, order IDs, CSS hex colors, and genuine codes; false positives remain visibly heuristic.
- Quota tests verify the provisioning stop threshold and the message-write pause threshold without acknowledging an unstored message.
- Verify Cloudflare Email Worker locally and test inbound delivery on a preview/test mail domain before configuring the production domain.

## 10. Environment and deployment contract

Document these variables in `.env.example` with placeholder values only:

- `DATABASE_URL`
- `AUTH_SECRET`
- `AUTH_GOOGLE_ID`
- `AUTH_GOOGLE_SECRET`
- `OWNER_EMAIL`
- `MAIL_DOMAIN` (placeholder `mail.example.com`; replace with dedicated non-personal receiving domain)
- `EMAIL_WEBHOOK_SECRET`
- `SESSION_MAX_AGE_DAYS` (default 180, allowed 1–365)
- `TURNSTILE_SECRET_KEY` and `NEXT_PUBLIC_TURNSTILE_SITE_KEY` (optional; unused in personal mode)
- `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (optional; all three are needed for background push)
- `MAX_ACCOUNTS` (default 1)
- `MAX_INBOXES_PER_ACCOUNT` (default 30)
- `MAX_ACTIVE_INBOXES_GLOBAL` (default 30)
- `MAX_MESSAGES_PER_INBOX` (default 100)
- `MAX_RAW_EMAIL_BYTES` (default 2 MiB)
- `MAX_STORED_BODY_BYTES` (default 64 KiB)
- `CRON_SECRET` (protects the daily housekeeping endpoint)

Keep Worker webhook URL and HMAC secret in Worker secrets, not committed configuration. Include production and preview separation. Do not include real domain tokens, OAuth credentials, or database URLs in source control.
