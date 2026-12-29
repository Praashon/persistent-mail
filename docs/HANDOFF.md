# Handoff

Last updated: 2026-12-29. Status: **deployed** up to `e3652a8`, which includes the Android backend
(`8c66152`). The signed Android app `v1.0.2` (code `102`) works on a real phone against production.
[`PLAN.md`](../PLAN.md) is the canonical specification.

## Current architecture

- **App:** Next.js 15 App Router on Node.js, on Vercel Hobby. Server-rendered pages plus
  JSON routes under `src/app/api`.
- **Sign-in:** Google OAuth through Auth.js. Only `OWNER_EMAIL` can sign in. Sessions are signed
  JWT cookies; access checks re-read the user row from the database on every request.
- **Database:** Neon Postgres in preview/production, PGlite locally. Three migrations in
  `db/migrations`, all applied on production Neon.
- **Mail ingress:** the live Cloudflare Email Worker is `workers/mailto-router`. It signs each raw
  message and posts it to `/api/webhooks/email`, which verifies, parses, sanitizes, and stores it.
- **Housekeeping:** daily Vercel cron to `/api/cron/housekeeping`.

## What changed for personal mode

- Defaults: 1 account, 30 active inboxes (per account and global), 30 inbox creations per hour. A
  value set in Vercel or `.env.local` overrides these.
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

## Clear messages

`DELETE /api/inboxes/[id]/messages` (and the audited `/api/owner/...` version) permanently deletes every
message in an inbox. The inbox stays active. Deleting an inbox still leaves a permanent tombstone.

## Phone and tablet email view

Below 64rem (Tailwind `lg`) an open email fills the screen (`.pm-reader-open` in `globals.css`). The
list stays laid out but hidden, which preserves its scroll position. `use-reader-history.ts` keeps one
extra history entry while the view is open, so the browser's Back button closes it. The message ID is
in the entry's state, never in the URL. A reload shows the list.

## New mail alerts

The bell beside Wait for mail turns on a chime (synthesized, no audio file) and browser notifications. Choices
are kept in `localStorage` (`pm-notify-sound`, `pm-notify-browser`). Alerts fire only when Refresh or Wait
for mail finds new messages, never on page load, on an inbox switch, or in the owner panel.
Chrome on Android refuses notifications created by a page, so those go through `public/notify-sw.js`,
which has no fetch handler. With background push on, the page leaves notifications to the service worker.

## Background push and the installable app

`src/lib/services/push.ts` stores devices and sends notifications. The webhook schedules it with
`after()` once a message is stored. `GET`, `POST`, and `DELETE /api/push-subscriptions` list,
register, and remove devices. The alerts window (`alerts-button.tsx`, `push-client.ts`) turns push on per
device, hides details, or turns it off everywhere. `sign-out-form.tsx` turns it off before signing out.
`public/notify-sw.js` shows notifications and opens the inbox; `src/app/manifest.ts` makes the app
installable. Without the keys, the switch is not shown. In production the migration is applied and the
three `VAPID_*` variables are set.

## Android backend, phase 1

The server side and the pairing dialog. The rules are in `PLAN.md` section 4.

- `src/lib/services/devices.ts` and `/api/devices/**` handle pairing, listing, revoking, and push
  settings. `mobile-app-button.tsx` is the dialog, drawing its QR code with `qrcode.react`.
- `getOptionalSession()` handles any `Bearer` header before the cookie and sets `user.deviceId`.
  `requireActiveUser()` accepts devices. Use `requireWebSession()` for anything a phone must not do;
  `requireOwner()` already includes it.
- `src/lib/services/fcm.ts` sends Android push with `node:crypto` and `fetch`. The webhook starts it
  beside Web Push in one `after()` call, sharing one rate-limit count per email.
- Google has deprecated the FCM `token` field in favor of `fid`. The server sends `token`, which accepts
  both for now, so the app may register either kind of ID. Plan a switch to `fid`.

Deployed on Vercel, with `0003_mobile_devices.sql` applied on production Neon. A new environment needs that
migration **before** the code, because daily housekeeping fails without its tables. Android push stays off
until the three `FCM_*` variables are set.

## Android app, phase 3

A Kotlin and Compose app in `android/`, package `com.prashon.persistentmail`, Android 8.0 or later.

- `data/`: `MailApi` (HTTP), `Session` (one pairing at a time; a `401` wipes it), `MailRepository`, the
  Room cache, and the encrypted credentials. `mail/`: plain Kotlin rules with unit tests. `ui/`:
  screens. `push/`: Firebase messages and notifications.
- `mail/EmailDocument.kt` is a copy of `email-srcdoc.ts`. Change both together.
- Library versions are the newest that build with `compileSdk 35`. Raise that before raising them.
- `google-services.json` is optional and ignored by Git. Without it, notifications are turned off.
- `ui/Theme.kt` holds the colours, type, and shapes; `ui/Common.kt` holds the shared pieces. The theme
  choice (System, Light, Dark) is kept in DataStore and applied in `MainActivity`. `AppTheme` overrides
  the night setting below it, so `isSystemInDarkTheme()` answers for the app, not for the phone.
- `mail/LocalPart.kt` repeats the address-name rules of `packages/shared/src/address.ts` for a hint while
  typing. The server still decides. Change both together.
- The notification switches move at once and save behind it (`ui/LatestSave.kt`). A failed save moves them
  back and shows why.
- Swiping a message only opens the delete confirmation. Screen readers get a "Delete message" action.
- Sharing from a message exports that message only. "Export inbox" in the inbox menu uses the server's
  export, which always covers the whole inbox.

### Install the APK

The server must run the phase 1 backend first, or pairing fails.

1. On GitHub, open **Actions → Android** and choose the newest successful run. It starts on a push that
   touches `android/`, or by hand with **Run workflow**.
2. Under **Artifacts**, download `persistent-mail-apk` and unzip it. Without the signing secrets below,
   the artifact is `persistent-mail-debug-apk` instead.
3. Copy the `.apk` file to the phone, open it, and allow installs from that source. With a cable,
   `adb install -r app-release.apk` does the same.
4. In the web app, open **Mobile app → Pair Android device** and scan the code.

A signed release APK installs over the previous one and keeps the pairing. The first switch from a debug
APK is the exception: the key changes, so unpair and uninstall the old app once.

### Signing key

All four repository secrets are configured, and GitHub Actions has built and signed `v1.0.2` (code `102`).
The workflow signs a release APK when all of them exist, and builds a debug APK otherwise:

| Secret                      | Value                                                       |
| --------------------------- | ----------------------------------------------------------- |
| `ANDROID_KEYSTORE_BASE64`   | The output of `base64 -w0 release.jks`                      |
| `ANDROID_KEYSTORE_PASSWORD` | The keystore password                                       |
| `ANDROID_KEY_ALIAS`         | The key's alias, `persistent-mail` with the command below   |
| `ANDROID_KEY_PASSWORD`      | The same password: `keytool` uses one for the store and key |

To set up a fork, create a key once, outside the repository. `keytool` asks for the password:

```bash
keytool -genkeypair -keystore release.jks -alias persistent-mail -keyalg RSA -keysize 4096 -validity 10000
```

Keep a private backup of the file and its password. With a different key, Android refuses to update the
app, and it has to be uninstalled and paired again. Every run raises the version: `versionCode` is 100
plus the run number, and the name is `1.0.<run number>`. A local `./gradlew assembleRelease` without the
`ANDROID_KEYSTORE_PATH`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, and `ANDROID_KEY_PASSWORD`
variables leaves the APK unsigned.

In a public repository, anyone signed in to GitHub can download workflow artifacts. The APK holds no
server address, token, or signing key, but it does include the Firebase client settings when they are used.

For notifications, store the Firebase file as the repository secret `ANDROID_GOOGLE_SERVICES_JSON`
(the output of `base64 -w0 android/app/google-services.json`) and set the three `FCM_*` variables on
Vercel.

## Performance

- `vercel.json` pins functions to Singapore (`sin1`), next to the Neon database.
- A request reads the `users` row once, in `getOptionalSession()`. The Auth.js `jwt` callback queries
  only on sign-in or an explicit update, so access decisions must keep using `getOptionalSession()`.
- Member reads and message deletes run without a transaction: one query for a message or a delete, and
  two parallel queries for a message list. Each checks ownership itself. Owner routes keep their
  transaction and audit entry.
- Inbox pages render the first page of messages on the server.
- Switching, creating, and deleting inboxes changes the URL with `history.pushState` or `replaceState`,
  not the Next.js router, so the page and its opened-message cache stay in place. When Back or Forward
  restores an old copy of the page, the workspace refreshes its inbox list and messages.
- The inbox keeps up to 50 opened messages in memory, cancels outdated requests, and removes a deleted
  message at once, restoring it if the server refuses. Owner reads are never cached, so each one is
  audit-logged.

## Verified on 2026-12-28

- Lint, format check, type-check, app tests, worker tests, and production build pass.
- The 5 Postgres concurrency tests, including simultaneous pairing, pass against a disposable Postgres 17 container. They are skipped
  unless `TEST_DATABASE_URL` is set.
- Local dev server with Postgres 17 and headless Chromium: owner sign-in, non-owner rejection,
  180-day cookie, daily renewal, session surviving a stopped database, 15-inbox limit, sign-out.
- `mailto-router` in the local Workers runtime (`wrangler dev`) against the app: delivery to a custom
  name, rejection of unknown, reserved, and foreign addresses, the forward, and a temporary failure
  while the app was down.
- Android phase 1 on a local dev server with headless Chromium: pairing, QR content, code reuse and
  expiry, token access and refusals, revoking. FCM was tested only against a stand-in for Google.
- Android app on an Android 15 emulator against a local server: pairing by camera and by typing, every
  screen in light mode, reading offline, waiting for mail, sharing, revoking, and unpairing with and
  without a connection. A hostile email placed directly in the app's database made no network
  request. Notifications were tested with simulated pushes, not through Firebase.

On 2026-12-29, the workflow's build step was run locally with a throwaway key, and version 108 installed over
an unpaired 107. GitHub Actions then built `v1.0.2` (code `102`) with the real secrets, and the owner confirmed
it working on a real phone against production. Updating a paired phone in place is still to be confirmed.

Also on 2026-12-29, after the redesign and with the same emulator setup, without a crash: pairing by typing,
creating custom and random addresses, search, copying, waiting for mail, swiping to cancel and to delete, the
reader, reading a saved message offline, all three theme settings, and unpairing. Text at 200% was checked on
the reader and message list. Scanning a real QR code and TalkBack were not tested again.

## Live in production

The owner confirmed on 2026-12-28 that Vercel, Google OAuth, Neon Postgres, and the Cloudflare
`mailto-router` Worker are deployed and work together. All three mail paths were verified end to end:

1. A custom Persistent Mail address reaches its inbox.
2. The reserved `hi` address still reaches the owner's personal mailbox.
3. Mail to the personal forwarding subdomain is still forwarded.

Real domains, personal addresses, and database identifiers stay out of this repository.

Not yet confirmed: a real push notification from production, a successful scheduled housekeeping run, Worker CPU time against the 10 ms limit
on a large message, and screen readers.

## Next step

Confirm in the Vercel logs that the daily housekeeping cron (03:00 UTC) has run. A successful run logs
one line, `housekeeping_complete`, with the number of rows removed from each table.

## Production mail routing (settled 2026-12-28)

`workers/mailto-router/worker.js` is the catch-all Email Worker for the production domain. It has no
imports, so it can be pasted into the Cloudflare dashboard. Routing order:

1. `@FORWARD_SUBDOMAIN` is forwarded to `PERSONAL_FORWARD_EMAIL`.
2. Valid, non-reserved `@MAIL_DOMAIN` names, custom or random, go to the signed webhook. Unknown
   addresses get a 404 there and are rejected.
3. Everything else is rejected.

| Setting                  | Required                                            | Store as |
| ------------------------ | --------------------------------------------------- | -------- |
| `MAIL_DOMAIN`            | Yes; must match the web app                         | Variable |
| `WEBHOOK_URL`            | Yes; final `/api/webhooks/email` URL, no redirects  | Secret   |
| `EMAIL_WEBHOOK_SECRET`   | Yes; must match the web app                         | Secret   |
| `FORWARD_SUBDOMAIN`      | Optional; set together with the next one            | Variable |
| `PERSONAL_FORWARD_EMAIL` | Optional; a verified Cloudflare destination address | Secret   |

`MAX_RAW_EMAIL_BYTES` is also optional (default 2 MiB). Tests live in
`workers/email-ingress/tests/mailto-router.test.ts` and run with `pnpm test:worker`.

Before changing the live Worker again (needs owner approval):

- Save a copy of its current code. Pasting this file replaces everything in it.
- Keep a dedicated Cloudflare routing rule for `hi` and any other personal address on the domain. The
  catch-all rejects reserved names and any name that is not an active inbox.
- Keep both forward settings present. If only one is set, personal mail to that subdomain is rejected.

## Follow-ups

- An existing `.env.local` with `MAX_ACCOUNTS=10`, `MAX_INBOXES_PER_ACCOUNT=5`, and
  `MAX_ACTIVE_INBOXES_GLOBAL=50` overrides the new defaults.
- Unused code kept on purpose: `/owner/invites` and `/owner/requests` pages and their APIs, the
  invite service, Turnstile helper and CSP entries, `InviteRequestForm`, `OnboardingForm`, and the
  pending-invite session fields.
