# Project Instructions for Coding Agents

## Required reading and authority

Before changing this repository, read `PLAN.md` and `README.md` in full.

- `PLAN.md` is the canonical product, architecture, security, and acceptance specification.
- `README.md` is the human-facing project overview and setup guide.
- `persistent_mail_architecture_blueprint.md` is historical input only. It contains assumptions that were rejected or corrected. Do not use it to override `PLAN.md`.
- If these documents conflict with one another or with a later explicit owner instruction, stop and report the conflict before making the affected change.

## Mission and fixed boundaries

Build Persistent Mail as a private, owner-only, receive-only email alias inbox for a single user, its owner. It is a best-effort personal project with strict limits, not an unlimited public email service.

- Follow `PLAN.md` for the selected stack, data model, access rules, retention rules, limits, rollout, and acceptance criteria.
- Only the configured owner can sign in. Do not re-enable invites or additional accounts without a new owner decision recorded in `PLAN.md`.
- The owner can inspect every inbox. Keep that access disclosed in the UI and record owner access in the audit log.
- Do not implement outbound email, attachment storage, public bulk APIs, public signup, or time-based message expiry.
- Do not build Gmail-account provisioning, domain rotation, fingerprint changes, or other ways to evade a website's email restrictions. Never promise acceptance by X/Twitter or any other third party.
- Never expose message bodies, OAuth credentials, webhook secrets, invite codes, or session tokens in logs, telemetry, error output, screenshots, or commits.
- Render email content as untrusted input. Keep scripts, forms, remote images, remote styles, and active content blocked.

## Working method

1. Inspect the repository, existing changes, package manifests, and installed versions before editing. Preserve existing user work.
2. Verify current provider and library behavior against primary documentation when it affects implementation. Do not copy historical quotas or deprecated APIs from the old blueprint.
3. Implement in the phases in `PLAN.md`. Keep changes small enough to review and update documentation when behavior or setup changes.
4. Add and run the checks required by `PLAN.md`; report exact commands and results. Never claim a check passed if it was not run.
5. Keep local development independent from production services where practical. Use test credentials and synthetic email fixtures; never commit real secrets.
6. Do not change authoritative DNS, configure live email routing, create or rotate provider credentials, send invitations, purchase services, or deploy to production without the owner's explicit approval.
7. Before finishing, review the diff for authorization gaps, data leakage, unsafe HTML rendering, unintended DNS or deployment changes, and divergence from `PLAN.md`.

## Documentation and agent compatibility

Keep `AGENTS.md` focused on durable instructions and point agents to `PLAN.md` for detailed decisions. Keep the README accurate for the implemented state. Do not silently introduce new product behavior; document a material gap and ask the owner before changing the agreed design.

