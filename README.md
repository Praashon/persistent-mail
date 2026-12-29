<div align="center">

# 📬 Persistent Mail

**Your own private, receive-only email aliases. Self-hosted, for one person.**

Give every website its own address, keep it for as long as you like, and read the mail on the web or on Android.

![Next.js](https://img.shields.io/badge/Next.js-15-000000?logo=nextdotjs&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![Postgres](https://img.shields.io/badge/Neon-Postgres-4169E1?logo=postgresql&logoColor=white)
![Cloudflare Workers](https://img.shields.io/badge/Cloudflare-Email_Workers-F38020?logo=cloudflare&logoColor=white)
![Kotlin](https://img.shields.io/badge/Android-Jetpack_Compose-7F52FF?logo=kotlin&logoColor=white)

[Features](#features) · [How it works](#how-it-works) · [Quickstart](#local-quickstart) · [Self-hosting](#self-hosting-guide) · [Limits](#boundaries-and-disclosures)

</div>

---

## Features

| | |
| --- | --- |
| 🔐 **Owner-only sign-in** | Google OAuth with one allowed account (`OWNER_EMAIL`). Everyone else is rejected, and nothing is stored about them. |
| 🏷️ **Aliases that last** | Pick a name (`shopping@…`) or generate a random 26-character address. Up to 30 active inboxes, with no time expiry. |
| 🗂️ **Predictable storage** | Each inbox keeps its newest 100 messages. The 101st removes the oldest, with a warning from 90. |
| 🛡️ **Untrusted by default** | Email HTML is sanitized and shown in a locked-down frame. Scripts, forms, remote images, and remote styles are blocked. |
| 🔢 **Codes and links** | Possible verification codes and links are pulled out for one-tap copying. They are guesses, and labeled that way. |
| 🔔 **Optional notifications** | Web Push for browsers and Firebase Cloud Messaging for Android, each with a setting to hide sender and subject. |
| 📱 **Native Android app** | Kotlin and Jetpack Compose. Pairs by QR code, reads saved mail offline, and has light and dark themes. |
| 📤 **Your data** | Export to JSON or Markdown. Delete a message, clear an inbox, or retire an address for good. |

## How it works

```mermaid
flowchart LR
    S([Sender]) -->|SMTP| R[Cloudflare<br/>Email Routing]
    R --> W[Email Worker<br/>size check + HMAC signature]
    W -->|signed raw message| H

    subgraph V[Next.js on Vercel]
        H[Webhook<br/>verify, parse, sanitize]
        A[JSON API and web pages]
    end

    H --> D[(Neon<br/>Postgres)]
    D --- A
    A -->|Google sign-in| B[Web app]
    A -->|paired device token| M[Android app]
    H -.->|optional push| B
    H -.->|optional FCM| M
```

1. Cloudflare receives the email and hands it to a small Worker. The Worker checks the size, signs the raw
   message, and posts it to the app.
2. The webhook verifies the signature, timestamp, and one-time nonce, then parses and sanitizes the message and
   stores it in one transaction.
3. If the app or the database is down, the Worker reports a temporary failure so that the sender tries again.
   Mail is not acknowledged before it is stored.

## Local quickstart

You need **Node.js 22+** and **pnpm 12**. No cloud accounts are required.

```bash
git clone <your-fork-url> persistent-mail
cd persistent-mail
pnpm install
cp .env.example .env.local
```

In `.env.local`, set:

```ini
DATABASE_URL=pglite://./.data/pglite
DEV_AUTH_BYPASS=true
```

The first is an embedded Postgres saved on disk. The second signs you in without Google and works only in local
development: production refuses to start with it.

```bash
mkdir -p .data
pnpm db:migrate
pnpm dev
```

Open <http://localhost:3000>, sign in with the address in `OWNER_EMAIL`, and create an inbox. Then send it a
synthetic email from a second terminal:

```bash
pnpm dev:send-email --to <name>@mail.example.com
```

## Self-hosting guide

You need a domain you control, and accounts with [Neon](https://neon.com), [Vercel](https://vercel.com),
[Cloudflare](https://www.cloudflare.com), and Google Cloud. The project is designed to fit their free plans.
Limits change, so check them first.

Every variable is described in [`.env.example`](.env.example). Before you touch live DNS, work through the
[DNS and deployment checklist](docs/DNS_AND_DEPLOYMENT_CHECKLIST.md).

### 1. Database: Neon Postgres

Create a Neon project and copy its connection string. Then apply the migrations from your computer, in Bash.
Reading the value this way keeps it out of your shell history:

```bash
read -rs DATABASE_URL && export DATABASE_URL
pnpm db:migrate
unset DATABASE_URL
```

Run this again after an update that adds files to `db/migrations`, **before** deploying the new code.

### 2. Sign-in: Google OAuth

1. In the Google Cloud console, configure the consent screen and create an OAuth client of type **Web application**.
2. Add the redirect URI `https://<your-app>/api/auth/callback/google`.
3. Keep the client ID and secret for `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET`.
4. Set `OWNER_EMAIL` to your Google account's address, and turn on 2-Step Verification for that account.

### 3. Web app: Vercel

Import your fork into Vercel and set these variables for **Production**:

| Variable | Value |
| --- | --- |
| `DATABASE_URL` | The Neon connection string |
| `AUTH_SECRET` | `openssl rand -base64 32` |
| `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` | From step 2 |
| `OWNER_EMAIL` | The only account that may sign in |
| `MAIL_DOMAIN` | The domain that receives mail, such as `mail.example.com` |
| `EMAIL_WEBHOOK_SECRET` | `openssl rand -hex 32`; the Worker needs the same value |
| `CRON_SECRET` | `openssl rand -hex 24` |

Leave `DEV_AUTH_BYPASS` unset. Use separate values and a separate database for Preview deployments.

[`vercel.json`](vercel.json) schedules the daily housekeeping job, which Vercel authorizes with `CRON_SECRET`. It
removes expired technical records and never deletes messages. The same file runs functions in Singapore (`sin1`):
change `regions` to the one nearest your database.

### 4. Incoming mail: Cloudflare

Add your domain to Cloudflare and turn on Email Routing. Then choose **one** Worker:

| Worker | Use it when |
| --- | --- |
| [`workers/email-ingress`](workers/email-ingress) | The domain is used only for Persistent Mail (recommended) |
| [`workers/mailto-router`](workers/mailto-router/worker.js) | The domain also receives other mail. It is a single file to paste into the dashboard, and it can forward one subdomain to a personal mailbox |

For `email-ingress`, set `MAIL_DOMAIN` under `[env.production.vars]` in
[`wrangler.toml`](workers/email-ingress/wrangler.toml), then deploy it and add its two secrets:

```bash
cd workers/email-ingress
pnpm exec wrangler deploy --env production
pnpm exec wrangler secret put WEBHOOK_URL --env production
pnpm exec wrangler secret put EMAIL_WEBHOOK_SECRET --env production
```

`WEBHOOK_URL` is `https://<your-app>/api/webhooks/email`. It must be the final address, because redirects are not
followed. For `mailto-router`, set `MAIL_DOMAIN`, `WEBHOOK_URL`, and `EMAIL_WEBHOOK_SECRET` in the Worker's
settings instead.

Finally, point the domain's **catch-all** routing rule at the Worker.

> [!IMPORTANT]
> Cloudflare documents catch-all rules for a domain itself, not for its subdomains. A separate domain is the
> simplest choice. If the domain already receives mail, save its DNS records before changing anything.

### 5. Optional extras

<details>
<summary><strong>Browser notifications (Web Push)</strong></summary>

Generate a key pair:

```bash
pnpm exec web-push generate-vapid-keys
```

Set `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, and `VAPID_SUBJECT` (your app's `https://` address) in Vercel and
redeploy. Then turn notifications on with the bell in an inbox, on each device.

</details>

<details>
<summary><strong>Android app (Android 8.0 or later)</strong></summary>

GitHub Actions builds the app in your fork, so you do not need Android Studio.

1. Fork this repository and enable Actions.
2. Create a signing key, once, outside the repository. Back it up: without it, you cannot update the installed app.

   ```bash
   keytool -genkeypair -keystore release.jks -alias persistent-mail -keyalg RSA -keysize 4096 -validity 10000
   ```

3. Add four repository secrets under **Settings → Secrets and variables → Actions**:

   | Secret | Value |
   | --- | --- |
   | `ANDROID_KEYSTORE_BASE64` | The output of `base64 -w0 release.jks` |
   | `ANDROID_KEYSTORE_PASSWORD` | The keystore password |
   | `ANDROID_KEY_ALIAS` | `persistent-mail` |
   | `ANDROID_KEY_PASSWORD` | The same password |

4. Run **Actions → Android → Run workflow**, download `persistent-mail-apk`, and install it. Later builds install
   over it and keep the pairing. Without the secrets, you get a debug APK that cannot be updated in place.
5. In the web app, open **Mobile app → Pair Android device** and scan the code.

On a public repository, anyone signed in to GitHub can download workflow artifacts. The APK contains no server
address, token, or signing key. If you add Firebase, it does contain your Firebase client settings.

</details>

<details>
<summary><strong>Android notifications (Firebase)</strong></summary>

1. Create a Firebase project and add an Android app with the `applicationId` from
   [`android/app/build.gradle.kts`](android/app/build.gradle.kts).
2. Store the output of `base64 -w0 google-services.json` as the repository secret `ANDROID_GOOGLE_SERVICES_JSON`,
   then build the app again.
3. Create a service account key for the same project. Copy its `project_id`, `client_email`, and `private_key` to
   `FCM_PROJECT_ID`, `FCM_CLIENT_EMAIL`, and `FCM_PRIVATE_KEY` in Vercel, and redeploy.

Firebase messages are not end-to-end encrypted: Google can read the sender and subject unless you hide them in the
app's settings.

</details>

## Boundaries and disclosures

Persistent Mail is a best-effort personal project with strict limits, not a public email service.

- **Receive-only.** It cannot send, reply, or forward from the app.
- **No attachments.** Only their name, type, and size are kept. The files are discarded.
- **Size limits.** Messages over 2 MiB are rejected. Up to 64 KiB of text and HTML is stored per message.
- **Addresses are final.** A deleted address is never reused, not even by you.
- **The owner sees everything.** The owner can read every inbox, and owner reads are written to an audit log without
  message content.
- **No promises about other websites.** A site may refuse your address. This project does not evade such blocks, rotate
  domains, or create Gmail accounts.
- **Not for important accounts.** Do not use it for banking, government, or primary account recovery.
- **No guarantees.** It targets free plans, whose limits can change, and has no uptime or delivery promise. Vercel's
  Hobby plan allows only personal, non-commercial use.

## Development

```bash
pnpm lint            # ESLint, no warnings allowed
pnpm format:check    # Prettier
pnpm typecheck       # App, packages, and Workers
pnpm test            # App tests, on embedded Postgres
pnpm test:worker     # Email Worker tests
pnpm build           # Production build
pnpm verify          # All of the above
```

The Android app needs JDK 17+ and an Android SDK with platform 35 (`ANDROID_HOME`):

```bash
cd android && ./gradlew testDebugUnitTest assembleDebug
```

To also run the concurrency tests, set `TEST_DATABASE_URL` to a disposable Postgres database, never production:

```bash
TEST_DATABASE_URL="postgres://user:pass@localhost:5432/persistent_mail_test" pnpm test
```

### Project layout

```text
src/                     Next.js app: pages, API routes, auth, services
db/migrations/           SQL migrations
packages/shared/         Address rules and webhook signing, shared with the Worker
workers/email-ingress/   Email Worker for a dedicated domain
workers/mailto-router/   Email Worker for a domain that also gets other mail
android/                 Kotlin and Jetpack Compose app
scripts/                 Migrations and synthetic test emails
tests/                   App tests
.github/workflows/       CI and the Android build
```

### Documentation

- [`PLAN.md`](PLAN.md): the specification for product, architecture, security, and acceptance
- [`docs/HANDOFF.md`](docs/HANDOFF.md): current state and next steps
- [`docs/DNS_AND_DEPLOYMENT_CHECKLIST.md`](docs/DNS_AND_DEPLOYMENT_CHECKLIST.md): checks before going live
- [`AGENTS.md`](AGENTS.md): instructions for coding agents
- [`persistent_mail_architecture_blueprint.md`](persistent_mail_architecture_blueprint.md): the original idea, replaced
  by `PLAN.md`
