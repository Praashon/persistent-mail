import Link from "next/link";
import { ArrowRight, HardDrive, Inbox, KeyRound, Mail, UserCheck, Users } from "lucide-react";
import { CharacterStage } from "@/components/ui/character-stage";
import { buttonClass } from "@/components/ui/button";
import { formatBytes } from "@/components/ui/client-utils";
import { Badge, Notice } from "@/components/ui/notice";
import type { OwnerOverview } from "@/lib/services/owner";

function clampPct(value: number): number {
  if (!Number.isFinite(value)) {
    return 0;
  }
  return Math.max(0, Math.min(100, value));
}

function formatPct(value: number): string {
  if (!Number.isFinite(value)) {
    return "0.0%";
  }
  return `${Math.max(0, value).toFixed(1)}%`;
}

export function OverviewPanel({ overview }: { overview: OwnerOverview }) {
  const { databaseUsage, providerError, counts, limits } = overview;
  const stopPct = clampPct(limits.provisioningStopPct);
  const pausePct = clampPct(limits.writePausePct);
  const usagePct = databaseUsage ? clampPct(databaseUsage.usagePct) : 0;

  const barTone = databaseUsage?.writesPaused
    ? "bg-error"
    : databaseUsage?.provisioningPaused
      ? "bg-warning"
      : "bg-primary";

  const statCards = [
    {
      label: "Users",
      value: `${counts.activeUsers} / ${limits.maxAccounts}`,
      detail: `${counts.totalUsers} total accounts`,
      href: "/owner/users",
      icon: Users,
    },
    {
      label: "Inboxes",
      value: `${counts.activeInboxes} / ${limits.maxActiveInboxesGlobal}`,
      detail: `${counts.deletedInboxes} deleted tombstones`,
      href: "/owner/inboxes",
      icon: Inbox,
    },
    {
      label: "Messages",
      value: `${counts.totalMessages}`,
      detail: `FIFO cap ${limits.maxMessagesPerInbox}/inbox`,
      href: "/owner/inboxes",
      icon: Mail,
    },
    {
      label: "Pending requests",
      value: `${counts.pendingRequests}`,
      detail: "Auto-deleted after 30 days",
      href: "/owner/requests",
      icon: UserCheck,
    },
    {
      label: "Active invites",
      value: `${counts.activeInvites}`,
      detail: "Unused & unexpired codes",
      href: "/owner/invites",
      icon: KeyRound,
    },
  ] as const;

  const limitItems = [
    { label: "Max active accounts", value: String(limits.maxAccounts) },
    { label: "Max inboxes per account", value: String(limits.maxInboxesPerAccount) },
    { label: "Global active inbox cap", value: String(limits.maxActiveInboxesGlobal) },
    { label: "Messages retained per inbox", value: String(limits.maxMessagesPerInbox) },
    { label: "Max raw inbound message", value: formatBytes(limits.maxRawEmailBytes) },
    { label: "Max stored body (text + HTML)", value: formatBytes(limits.maxStoredBodyBytes) },
    { label: "Provisioning stop threshold", value: `${limits.provisioningStopPct}%` },
    { label: "Message write pause threshold", value: `${limits.writePausePct}%` },
  ] as const;

  return (
    <div className="space-y-6">
      {providerError ? (
        <Notice tone="error" role="alert" title="Database quota provider error">
          {providerError}
        </Notice>
      ) : null}

      {databaseUsage?.writesPaused ? (
        <Notice tone="error" role="alert" title="Message writes are paused">
          Database storage has reached {formatPct(databaseUsage.usagePct)} of quota (pause threshold{" "}
          {limits.writePausePct}%). Inbound webhook requests fail with a retryable error instead of
          acknowledging unstored mail. Export and delete unneeded messages or inboxes to free space.
        </Notice>
      ) : databaseUsage?.provisioningPaused ? (
        <Notice tone="warning" role="alert" title="New provisioning is paused">
          Database storage has reached {formatPct(databaseUsage.usagePct)} of quota (stop threshold{" "}
          {limits.provisioningStopPct}%). New accounts and inboxes are blocked until usage drops
          below the threshold.
        </Notice>
      ) : null}

      <section
        aria-labelledby="storage-heading"
        className="cairn-enter rounded-[14px] bg-surface-lowest p-6 shadow-soft"
        style={{ animationDelay: "40ms" }}
      >
        <div className="flex flex-col gap-6 sm:flex-row sm:items-start sm:justify-between">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <HardDrive aria-hidden="true" className="h-5 w-5 text-primary" />
              <h2
                id="storage-heading"
                className="font-display text-[22px] leading-7 tracking-[-0.3px] text-ink"
              >
                Database storage quota
              </h2>
              {databaseUsage?.isOverride ? <Badge tone="neutral">Test override</Badge> : null}
            </div>

            {databaseUsage ? (
              <>
                <div className="mt-4 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <p className="font-display text-[32px] leading-[38px] tracking-[-0.6px] text-ink">
                    {formatBytes(databaseUsage.usedBytes)}
                  </p>
                  <p className="text-[14px] text-ink-muted">
                    of {formatBytes(databaseUsage.quotaBytes)} ({formatPct(databaseUsage.usagePct)})
                  </p>
                </div>

                <div className="mt-4 flex flex-wrap gap-2">
                  <Badge tone={databaseUsage.provisioningPaused ? "warning" : "success"}>
                    {databaseUsage.provisioningPaused
                      ? "Provisioning paused"
                      : "Provisioning active"}
                  </Badge>
                  <Badge tone={databaseUsage.writesPaused ? "error" : "success"}>
                    {databaseUsage.writesPaused ? "Message writes paused" : "Message writes active"}
                  </Badge>
                </div>

                <div className="mt-6">
                  <div className="relative pt-6 pb-7">
                    <div
                      role="progressbar"
                      aria-label="Database storage usage"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={Math.round(usagePct * 10) / 10}
                      className="h-5 w-full overflow-hidden rounded-[6px] bg-surface-high"
                    >
                      <div
                        className={`h-full rounded-[6px] transition-all duration-300 ${barTone}`}
                        style={{ width: `${usagePct}%` }}
                      />
                    </div>

                    <div
                      className="pointer-events-none absolute top-4 bottom-5 flex -translate-x-1/2 flex-col items-center"
                      style={{ left: `${stopPct}%` }}
                      aria-hidden="true"
                    >
                      <span className="h-9 w-0.5 bg-ink opacity-75" />
                    </div>
                    <div
                      className="pointer-events-none absolute top-0 -translate-x-1/2 text-[11px] font-semibold whitespace-nowrap text-ink-muted"
                      style={{ left: `${stopPct}%` }}
                    >
                      {limits.provisioningStopPct}% stop
                    </div>

                    <div
                      className="pointer-events-none absolute top-4 bottom-5 flex -translate-x-1/2 flex-col items-center"
                      style={{ left: `${pausePct}%` }}
                      aria-hidden="true"
                    >
                      <span className="h-9 w-0.5 bg-error" />
                    </div>
                    <div
                      className="pointer-events-none absolute bottom-0 -translate-x-1/2 text-[11px] font-semibold whitespace-nowrap text-error"
                      style={{ left: `${pausePct}%` }}
                    >
                      {limits.writePausePct}% pause
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-x-6 gap-y-1 text-[12px] text-ink-muted">
                    <span>
                      At {limits.provisioningStopPct}%: new account &amp; inbox provisioning stops.
                    </span>
                    <span>
                      At {limits.writePausePct}%: message writes pause (inbound retries/bounces).
                    </span>
                  </div>
                </div>
              </>
            ) : (
              <div className="mt-4">
                <Notice tone="info" role="status">
                  Storage metrics are currently unavailable. Operational caps still apply on the
                  server.
                </Notice>
              </div>
            )}
          </div>

          <div className="hidden h-28 w-28 shrink-0 sm:block">
            <CharacterStage
              name="vault-keeper"
              alt="Vault keeper overseeing storage limits"
              size={96}
              tone="violet"
            />
          </div>
        </div>
      </section>

      <section aria-labelledby="counts-heading">
        <h2 id="counts-heading" className="sr-only">
          Service counts
        </h2>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
          {statCards.map((card, index) => {
            const Icon = card.icon;
            return (
              <Link
                key={card.label}
                href={card.href}
                className="cairn-enter cairn-card group flex flex-col justify-between rounded-[14px] bg-surface-lowest p-5 shadow-soft hover:shadow-lift focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                style={{ animationDelay: `${80 + index * 45}ms` }}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[12px] font-semibold tracking-[0.4px] text-ink-muted uppercase">
                      {card.label}
                    </span>
                    <span className="inline-flex h-8 w-8 items-center justify-center rounded-[6px] bg-surface-container text-primary">
                      <Icon aria-hidden="true" className="h-4 w-4" />
                    </span>
                  </div>
                  <p className="mt-3 font-display text-[28px] leading-[34px] tracking-[-0.4px] text-ink">
                    {card.value}
                  </p>
                </div>
                <div className="mt-3 flex items-center justify-between gap-2 text-[12px] text-ink-muted">
                  <span>{card.detail}</span>
                  <ArrowRight
                    aria-hidden="true"
                    className="h-3.5 w-3.5 shrink-0 transition-transform group-hover:translate-x-0.5"
                  />
                </div>
              </Link>
            );
          })}
        </div>
      </section>

      <section
        aria-labelledby="limits-heading"
        className="cairn-enter rounded-[14px] bg-surface-lowest p-6 shadow-soft"
        style={{ animationDelay: "310ms" }}
      >
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2
              id="limits-heading"
              className="font-display text-[22px] leading-7 tracking-[-0.3px] text-ink"
            >
              Configured operating limits
            </h2>
            <p className="mt-1 text-[14px] leading-[22px] text-ink-muted">
              Free-tier quotas are mutable. Export and delete unneeded data to recover storage
              before thresholds pause service.
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href="/owner/invites" className={buttonClass("primary", "sm")}>
              Manage invites
            </Link>
            <Link href="/owner/requests" className={buttonClass("tonal", "sm")}>
              Review requests
            </Link>
          </div>
        </div>

        <dl className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {limitItems.map((item) => (
            <div key={item.label} className="rounded-[10px] bg-surface-low px-4 py-3">
              <dt className="text-[12px] font-semibold tracking-[0.4px] text-ink-muted uppercase">
                {item.label}
              </dt>
              <dd className="mt-1 font-mono text-[16px] font-semibold text-ink">{item.value}</dd>
            </div>
          ))}
        </dl>
      </section>
    </div>
  );
}
