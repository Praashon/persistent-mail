# Persistent Mail — Product and Architecture Plan

## 1. Purpose and product promise

Persistent Mail is a receive-only email alias and inbox service for the owner and a small group of invited users. A user can keep an address for a long time and read incoming messages across devices by signing back into their account.

The service is private and invite-only at launch. It is not an unlimited public service, is not guaranteed to remain free, and has no uptime or delivery SLA. The owner can inspect all messages; users must be told this before creating an account or inbox.

### Explicit boundaries

- No outbound sending, replying, forwarding, or invitation-email delivery from the app.
- No attachments stored or served. Store attachment filename, media type, and size metadata only.
- No time-based expiration of active addresses or retained messages.
- No promise that a third-party website accepts an address. Do not evade website blocks, provision Gmail accounts, rotate domains to evade blocklists, or disguise the service's identity.
- No banking, government, primary recovery, or other high-stakes account recommendation.
- No continuous background polling. Provide manual refresh and a user-triggered short wait mode.

## 2. Launch defaults and operating limits

These are the initial MVP defaults. Keep limits configurable where useful, but do not silently remove them.

| Area | MVP decision |
| --- | --- |
| Audience | Owner plus up to 9 invited accounts (10 accounts total) |
| Inbox count | Up to 5 active inboxes per account; 50 active inboxes total |
| Inbox address | 128 bits of CSPRNG entropy, encoded as a lowercase 26-character Base32 local part |
| Address lifetime | No time expiry; stays reserved after deletion and is never reassigned |
| Message retention | Newest 100 messages per inbox; the 101st evicts the oldest |
| Message body | At most 64 KiB combined text plus sanitized HTML after parsing |
| Raw inbound message | Reject over 2 MiB; do not truncate MIME data |
| Attachments | Never persist or expose attachment contents; retain metadata only |
| Invite code | Single use, cryptographically random, stored hashed, expires after 7 days |
| Invite request | Require one contact method (email or phone), optional short note; delete 30 days after submission |
| Local deployment | Best effort on free tiers; pause new creation before database storage is exhausted |

The 10-account / 50-inbox maximum bounds worst-case retained body content to about 313 MiB before database indexes and row overhead. Track actual Neon storage; caps do not guarantee that a provider's total quota will never be reached.

## 3. User and administrator flows

### Account sign-in and invitation

Use Google OAuth for app identity, through the currently supported Auth.js integration for Next.js. Google sign-in is only an authentication method; it does not issue the app's generated email address or make that address a Gmail mailbox. Require the owner to secure the Google account with MFA.

The owner identity is configured as an allowlisted email in server-side configuration. All other users need a valid, unused invite code during account creation. Generate invite codes in the owner control panel; store only a hash; mark the code redeemed in the same transaction that creates the user; enforce the account cap. The app does not email or text the invite code. The owner copies it and shares it out of band.

The public landing page has a “Request an invite” form. Require Turnstile and rate-limit requests. Save the contact method, optional note, status, and timestamps for owner review. Explain the purpose and 30-day retention period on the form. Delete each request 30 days after submission, whether it was resolved or not. The owner can approve or decline a request, create an invite, and delete the request earlier. Do not imply that submission guarantees access.

### Owner access and user privacy

The owner can manage accounts, invites, requests, inboxes, and read any message. This is an explicit product choice, not private storage from the service operator. Disclose it in the invite flow and privacy notice. Log owner reads, exports, deletions, account changes, and invite actions, with actor, target, action, and timestamp. Do not log message bodies or secret values.

The owner control panel may only be linked in the owner's signed-in UI, but every route and API operation must enforce the owner role on the server. A hidden or unusual URL is not an authorization control. Members may access only their own inboxes unless an explicitly authorized owner action is used.

## 4. Architecture and data flow

### Stack

- Next.js App Router, TypeScript, and server-rendered UI on Vercel Hobby for this non-commercial, private deployment.
- Cloudflare DNS and Email Routing on a dedicated mail subdomain; Cloudflare Email Worker for SMTP ingress.
- Neon Postgres as the only persistent application store.
- Auth.js Google OAuth for sign-in; Cloudflare Turnstile for invite-request bot friction.
- Use the current compatible versions and verify their official documentation when implementation begins. Do not treat any free-tier allowance as permanent.

### Mail domain and DNS

Use `mail.example.com` as a neutral placeholder receiving domain until the owner selects a dedicated non-personal domain. Before changing DNS, confirm the domain's current authoritative nameservers, existing apex website records, existing MX records, and whether Cloudflare Email Routing supports the selected domain configuration (note: native catch-all rules apply to apex domains). Preserve apex records and existing email service if sharing a zone. Do not change DNS as part of local code work.

The `.np` registry describes `.np` registrations as free, but registration cost does not confirm nameserver delegation, Cloudflare onboarding, or mail delivery. [Registry FAQ](https://register.com.np/FAQs/), [DNS configuration guidance](https://register.com.np/how-to-apply-dns)

### Provisioning

1. A signed-in member requests an inbox. Enforce the per-account and global caps in the database transaction.
2. Generate a lowercase local part from 128 random bits. Insert it under a database uniqueness constraint. On collision, generate a new value and retry a bounded number of times.
3. Associate the inbox with the account. Do not expose a bearer capability URL as the primary authorization method.
4. On deletion, mark the inbox deleted and retain its address tombstone. Incoming mail for deleted or unknown addresses is dropped or rejected without creating storage.

### Inbound email

1. Cloudflare receives email for the configured domain and invokes the Email Worker. Cloudflare's email handler has a 25 MiB platform limit, but this application accepts at most 2 MiB.
2. The Worker checks envelope recipient and raw size, does not run MIME parsing, and forwards the raw message to the Vercel webhook. If the raw message exceeds 2 MiB, reject it; do not truncate it into an invalid MIME message.
3. The Worker reads at most the configured 2 MiB once into a bounded buffer, computes the raw-body digest, signs the timestamp, request nonce, envelope metadata, and digest with HMAC-SHA-256, then posts it. Store and reject used nonces for the replay window; compare signatures in constant time. Measure this work against Cloudflare's 10 ms CPU allowance; if it exceeds the budget, lower the raw-message cap rather than adding MIME parsing or assuming a paid limit.
4. The Vercel Node route verifies the signature, timestamp, nonce, payload size, and recipient. Look up the exact normalized recipient and stop before message writes if it is unknown or deleted. Parse MIME with a maintained parser. Discard attachment bytes and normalize headers. Display Cloudflare-reported SPF/DKIM/DMARC results only when parsed from the raw header sequence according to Cloudflare's documented ordering; never use those values to authorize a user or trust an email's links.
5. Sanitize HTML with an allowlist. Strip scripts, forms, event handlers, remote styles, remote images, and active content. Block external images by default with no “load images” feature in MVP. Allow only safe link schemes such as HTTPS and mailto; never auto-navigate or auto-open links. Store text and sanitized HTML with a combined 64 KiB cap; extract OTP/link candidates from the parsed message before storage truncation.
6. In one database transaction, record the nonce, lock the inbox row, insert the message, and delete messages beyond the newest 100, ordered by `(received_at DESC, id DESC)`. Return success only after the transaction commits. The Worker returns successful SMTP handling only after it receives the webhook success response.
7. On temporary database or webhook failure, fail the Email Worker invocation so the sender can retry. Design for at-least-once delivery. A timestamp/HMAC does not prevent a captured request replay by itself, and email senders may retry after an uncertain response. Do not claim exactly-once delivery; duplicate messages may be visible where no stable delivery identifier exists.

Cloudflare Workers Free currently lists 100,000 requests/day and 10 ms CPU per invocation, so full MIME parsing in the Worker is not an acceptable dependency. Verify limits and runtime behavior during implementation. [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [Email Worker retry guidance](https://developers.cloudflare.com/email-service/api/route-emails/email-handler/)

### Read, refresh, export, and deletion

- Inbox and message endpoints require a valid session and account ownership checks. Owner reads use a distinct audited path.
- Fetch a bounded page of messages and sanitize content on the server; do not return attachment bytes.
- Offer JSON and Markdown export, plus per-message and per-inbox deletion. Explain that deleted addresses are not reused.
- Provide manual refresh and an opt-in burst mode polling every 5 seconds for at most 90 seconds, then stop automatically.
- Warn at 90 messages that the next incoming message will evict the oldest. Automatic eviction still occurs when the 101st message arrives, whether or not the user is online.

## 5. Database contract

Use migrations checked into the repository. Keep application access server-side; do not expose a direct database credential to the browser.

### Tables

- `users`: UUID primary key, OAuth provider subject (unique), normalized email (unique for this single-provider MVP), role (`owner` or `member`), status, created/updated timestamps.
- `invite_codes`: UUID, unique code hash, created-by owner ID, created/expiry/redeemed timestamps, redeemed user ID. Never store the raw invite code.
- `invite_requests`: UUID, contact method/value, optional bounded note, status, created/resolved timestamps. Delete every request 30 days after submission, whether resolved or pending.
- `inboxes`: UUID, owner user ID FK, lowercase local part (globally unique and never reused), status, created/deleted timestamps. Index owner and status.
- `messages`: UUID, inbox FK, received timestamp, sender, subject, normalized headers/authentication summary, text body, sanitized HTML, attachment metadata, OTP/link candidates. Index `(inbox_id, received_at DESC, id DESC)`.
- `webhook_nonces`: nonce primary key, timestamp/expiry, consumed timestamp. Prune expired rows opportunistically during webhook requests; messages themselves have no TTL.
- `rate_limits`: scope, HMAC-hashed client identifier or account ID, fixed-window start, count, expiry. Enforce limits with atomic upserts; do not store raw IP addresses.
- `audit_events`: UUID, actor, action, target type/ID, timestamp, bounded metadata. Exclude message bodies, access tokens, invite codes, and secrets; retain audit events for 90 days.
- `service_state`: one locked singleton row used to enforce global account and inbox caps atomically.

Normalize generated address local parts to lowercase before insert and lookup. Enforce uniqueness in Postgres rather than relying on random probability; retry collision at most five times, then return a safe temporary error. Lock the singleton service-state row and owner row when creating accounts/inboxes so global and per-account caps remain correct under concurrency. Lock the inbox row before inserting and trimming messages so concurrent deliveries cannot exceed the retention cap.

Use these initial fixed-window limits: at most 3 invite requests per hashed client IP per 24 hours; at most 5 failed invite redemptions per hashed client IP per hour; at most 5 inbox creation attempts per account per hour (with the 5-active-inbox cap still enforced); at most 10 exports per account per minute; at most 60 owner-panel mutations per minute. Require a successful Turnstile result for every invite request. Expire rate-limit buckets after 48 hours and clean them in the daily housekeeping job.

## 6. Storage and provider limits

The Neon Free plan currently documents 100 CU-hours, 1 GB Postgres storage, and 5 GB public transfer per project. Compute or transfer exhaustion can suspend service; reaching the storage cap can cause writes to fail. Vercel Hobby is restricted to personal, non-commercial use. Cloudflare Workers Free has request and CPU limits. These are mutable provider limits and must be rechecked before deployment. [Neon plans](https://neon.com/docs/introduction/plans), [Vercel Hobby](https://vercel.com/docs/plans/hobby), [Cloudflare Workers limits](https://developers.cloudflare.com/workers/platform/limits/)

Implement admin-visible database usage and provider error status. Warn before storage approaches the cap. Stop provisioning at the configured account/inbox cap and when database usage reaches 75% of the current quota. At 90%, pause message writes with a clear operational alert and fail inbound processing so sender retry/bounce behavior is visible; never acknowledge a message that was not durably stored. User exports and deletion are the remediation path. Avoid hidden paid overages.

Use one protected daily Vercel schedule to remove invite requests older than 30 days, audit events older than 90 days, expired invite-code rows, expired webhook nonces, and stale rate-limit buckets. It must never delete inbox messages. Verify the current Vercel Hobby scheduling limits before choosing the implementation. If scheduled cleanup cannot run, do not claim an exact request/audit deletion deadline in the UI until an equivalent cleanup path is available.

## 7. Security, abuse, and rendering requirements

- Enforce OAuth session and role authorization in every server route; verify account ownership for every inbox and message query.
- Apply CSRF protections through the authentication framework, secure HttpOnly session cookies, same-site policy appropriate to OAuth callback flows, and no token-bearing URLs for inbox access.
- Validate request schemas and bounds. Rate-limit sign-in-sensitive operations, invite requests, invite redemption, inbox creation, exports, and owner actions. Turnstile is bot friction, not the only rate limiter.
- Keep secrets in provider environment settings; separate preview and production secrets; never print secrets to logs.
- Treat sender, subject, headers, body, links, and filenames as untrusted. Use a safe HTML allowlist and sandboxed iframe without script or same-origin permissions. Set restrictive CSP and `Referrer-Policy: no-referrer`.
- Do not load remote images or styles. Do not auto-open verification links. Make OTP and link extraction user-controlled copy actions and label them heuristic.
- Cloudflare may authenticate/filter inbound sender mail before invoking the Worker. Test real senders; the product cannot promise acceptance or delivery for every sender or recipient site.

## 8. Implementation phases

1. **Repository foundation:** inspect repository, scaffold only what is absent, configure TypeScript, lint/format, environment validation, CI, and local development instructions.
2. **Database and identity:** migrations, Neon client, Google OAuth, owner allowlist, invite creation/redemption, access requests, roles, and audit events.
3. **Inbox lifecycle:** random address allocation, uniqueness/retry, account and global caps, listing, message paging, export, delete, and transactional 100-message FIFO retention.
4. **Mail ingress:** Worker, signed bounded webhook contract, nonce replay checks, MIME parse/sanitization, attachment metadata, storage limits, retry behavior, and test fixtures.
5. **Inbox interface:** generation, refresh/burst mode, safe email rendering, OTP/link candidates, theme/accessibility, request-invite form, and owner panel.
6. **Private deployment readiness:** preview configuration, protected daily housekeeping schedule, manual DNS checklist, secrets checklist, quota visibility, end-to-end mail verification, and owner handoff. Do not perform production DNS changes or deploy without explicit approval.

## 9. Verification and acceptance scenarios

Required checks before calling implementation complete:

- Concurrent creation never issues duplicate addresses; deleted addresses cannot be reissued; account and inbox caps are enforced under concurrency.
- Members cannot read or mutate another member's inbox; owner access works only for the configured owner and produces audit events.
- Invalid, expired, reused, and concurrent invite redemptions fail safely. Invite request rate limits and Turnstile failures are enforced.
- At 100 messages, insertion of the 101st keeps exactly the newest 100. Export, delete, and warning-at-90 behavior work.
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
- `TURNSTILE_SECRET_KEY`
- `NEXT_PUBLIC_TURNSTILE_SITE_KEY`
- `MAX_ACCOUNTS` (default 10)
- `MAX_INBOXES_PER_ACCOUNT` (default 5)
- `MAX_MESSAGES_PER_INBOX` (default 100)
- `MAX_RAW_EMAIL_BYTES` (default 2 MiB)
- `MAX_STORED_BODY_BYTES` (default 64 KiB)
- `CRON_SECRET` (protects the daily housekeeping endpoint)

Keep Worker webhook URL and HMAC secret in Worker secrets, not committed configuration. Include production and preview separation. Do not include real domain tokens, OAuth credentials, database URLs, or private invite codes in source control.
