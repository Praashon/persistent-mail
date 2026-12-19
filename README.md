# Persistent Mail

Persistent Mail is a planned open-source, self-hostable, receive-only email alias inbox. It is designed for the owner and a small group of invited users who need addresses that remain available over time.

> **Project status:** The architecture and implementation handoff are ready. The repository does not yet contain a runnable application. See [`PLAN.md`](PLAN.md) for the approved specification and [`AGENTS.md`](AGENTS.md) for coding-agent instructions.

## What it is

- Users sign in and create random, globally unique addresses on the configured mail domain.
- Addresses do not expire by time. Each inbox retains up to 100 messages; newer messages evict the oldest.
- Messages can be exported or deleted. Attachments are not stored.
- Access is invite-only. The owner can inspect all messages; that access must be disclosed to invitees.

Persistent Mail cannot guarantee that a website accepts an address. It does not provision Gmail accounts or try to bypass a site's email restrictions. Do not use it for banking, government, or primary recovery accounts.

## Planned stack

- Next.js App Router and TypeScript on Vercel
- Cloudflare DNS, Email Routing, and a small Email Worker
- Neon Postgres
- Google OAuth through Auth.js
- Cloudflare Turnstile for the public invite-request form

Free-tier operation is best effort and quota-limited. Provider plans and limits can change; this project does not promise unlimited usage, permanent free hosting, or an uptime SLA.

## Planned self-hosting requirements

You will need:

- A domain you control and permission to configure DNS/MX for a dedicated mail subdomain
- A Cloudflare account with the domain and Email Routing configured
- A Postgres database
- A Google OAuth client
- Turnstile site and secret keys
- A Node.js environment suitable for the Next.js app and a deployment target for the Cloudflare Worker

The initial deployment uses `mail.example.com` as the planned mail domain. Self-hosters must replace it with their own domain. Preserve existing website and email DNS records; follow the checklist in [`PLAN.md`](PLAN.md) before configuring MX records.

## Development

The application scaffold and runnable commands have not been added yet. Once implementation starts, the agent must add an `.env.example`, migration workflow, local development instructions, and documented build/test commands. Never put real secrets in `.env.example` or commit them.

## Documentation

- [`AGENTS.md`](AGENTS.md): mandatory instructions for coding agents.
- [`PLAN.md`](PLAN.md): canonical architecture, decisions, phased build, and acceptance criteria.
- [`persistent_mail_architecture_blueprint.md`](persistent_mail_architecture_blueprint.md): historical input, superseded by `PLAN.md`.

