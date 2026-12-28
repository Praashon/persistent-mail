"use client";

import {
  AlertTriangle,
  ExternalLink,
  FileText,
  KeyRound,
  Paperclip,
  ShieldCheck,
  Trash2,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import type { AuthSummary, MessageDetail } from "@/lib/services/inboxes";
import { buildEmailSrcDoc } from "@/components/inbox/email-srcdoc";
import { hasSeparateEmail, parseSenderDisplay } from "@/components/inbox/sender-utils";
import { Button } from "@/components/ui/button";
import { formatBytes, formatDateTime } from "@/components/ui/client-utils";
import { CopyButton } from "@/components/ui/copy-button";
import { ConfirmDialog } from "@/components/ui/modal";
import { Badge, Notice } from "@/components/ui/notice";

type DetailTab = "html" | "text" | "headers";

function authTone(value: string | null | undefined): "success" | "error" | "warning" | "neutral" {
  if (!value) {
    return "neutral";
  }
  const normalized = value.toLowerCase();
  if (normalized === "pass") {
    return "success";
  }
  if (normalized === "fail" || normalized === "softfail" || normalized === "permerror") {
    return "error";
  }
  if (normalized === "temperror" || normalized === "neutral") {
    return "warning";
  }
  return "neutral";
}

function isSafeHttpsUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}

function AuthSummaryCard({ summary }: { summary: AuthSummary }) {
  return (
    <div className="rounded-xl bg-surface-low p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
          <ShieldCheck aria-hidden="true" className="h-4 w-4 text-primary" />
          Authentication summary
        </p>
        <Badge tone="warning">Informational only</Badge>
      </div>
      <p className="mt-1.5 text-[12px] leading-[18px] text-ink-muted">
        Parsed from Cloudflare&apos;s inbound header sequence. Informational only — never used for
        authorization or link trust.
      </p>
      {summary.available ? (
        <dl className="mt-3 grid grid-cols-3 gap-2">
          {[
            ["SPF", summary.spf],
            ["DKIM", summary.dkim],
            ["DMARC", summary.dmarc],
          ].map(([label, value]) => (
            <div key={label} className="rounded-lg bg-surface-lowest p-2.5">
              <dt className="font-mono text-[11px] font-medium text-ink-muted uppercase">
                {label}
              </dt>
              <dd className="mt-1">
                <Badge tone={authTone(value)}>{value ?? "none"}</Badge>
              </dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="mt-2 font-mono text-[12px] text-ink-muted">
          No trusted Cloudflare auth header available
          {summary.reason ? ` (${summary.reason})` : ""}.
        </p>
      )}
      {summary.authservId ? (
        <p className="mt-2 font-mono text-[11px] text-ink-muted">
          authserv-id: {summary.authservId}
        </p>
      ) : null}
    </div>
  );
}

export function MessageDetailPane({
  message,
  loading,
  viewMode,
  onDelete,
}: {
  message: MessageDetail | null;
  loading: boolean;
  viewMode: "minimal" | "security";
  onDelete: (messageId: string) => void;
}) {
  const [tab, setTab] = useState<DetailTab>("html");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [isDark, setIsDark] = useState(false);

  useEffect(() => {
    const update = () => setIsDark(document.documentElement.classList.contains("dark"));
    update();
    const observer = new MutationObserver(update);
    observer.observe(document.documentElement, { attributes: true, attributeFilter: ["class"] });
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!message) {
      return;
    }
    setTab(message.sanitizedHtml.trim().length > 0 ? "html" : "text");
  }, [message]);

  const safeLinks = useMemo(
    () => (message?.extractedCandidates.links ?? []).filter((link) => isSafeHttpsUrl(link.url)),
    [message],
  );

  const srcDoc = useMemo(
    () => (message ? buildEmailSrcDoc(message.sanitizedHtml, isDark) : ""),
    [isDark, message],
  );

  if (loading) {
    return (
      <div className="flex h-full min-h-[320px] items-center justify-center rounded-3xl border bg-surface-lowest p-8">
        <p className="text-[13px] text-ink-muted">Loading message…</p>
      </div>
    );
  }

  if (!message) {
    return (
      <div className="flex h-full min-h-[320px] flex-col items-center justify-center rounded-3xl border bg-surface-lowest p-8 text-center">
        <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-container text-on-primary-container">
          <FileText aria-hidden="true" className="h-6 w-6" />
        </span>
        <p className="mt-3 text-[15px] font-semibold text-ink">Select a message to read</p>
        <p className="mt-1 max-w-[340px] text-[13px] text-ink-muted">
          Emails render inside a strict sandboxed iframe with scripts, forms, remote images, and
          remote styles blocked.
        </p>
      </div>
    );
  }

  const sender = parseSenderDisplay(message.sender, message.envelopeFrom);
  const envelopeFrom = message.envelopeFrom?.trim();
  const showEnvelope =
    Boolean(envelopeFrom) && envelopeFrom?.toLowerCase() !== sender.email?.toLowerCase();
  const otps = message.extractedCandidates.otps;
  const hasCandidates = otps.length > 0 || safeLinks.length > 0;

  return (
    <article className="flex min-h-full flex-col overflow-hidden rounded-3xl border bg-surface-lowest shadow-soft">
      <header className="flex flex-col gap-4 border-b bg-surface-low px-4 py-5 sm:px-6">
        <h2 className="font-display text-[22px] leading-[1.25] font-semibold tracking-[-0.3px] break-words text-ink sm:text-[26px]">
          {message.subject?.trim() || "(No subject)"}
        </h2>

        <div className="flex flex-wrap items-center gap-2">
          {message.textBody.length > 0 ? (
            <CopyButton
              value={message.textBody}
              label="Copy Message"
              copiedMessage="Plain text copied"
            />
          ) : null}
          <Button
            variant="dangerSoft"
            size="sm"
            onClick={() => setConfirmDelete(true)}
            aria-label="Delete message"
          >
            <Trash2 aria-hidden="true" className="h-3.5 w-3.5" />
            Delete
          </Button>
          {message.bodyTruncated ? (
            <Badge tone="warning">
              <AlertTriangle aria-hidden="true" className="h-3 w-3" />
              Truncated (64 KiB cap)
            </Badge>
          ) : null}
        </div>

        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-2">
          <div className="min-w-0">
            <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
              <p className="min-w-0 text-[15px] font-semibold break-words text-ink">
                <span className="sr-only">From: </span>
                {sender.name}
              </p>
              {sender.email ? (
                <span className="flex min-w-0 items-center gap-1">
                  {hasSeparateEmail(sender) ? (
                    <span className="min-w-0 rounded-2xl bg-primary-container px-3 py-0.5 font-mono text-[13px] break-all text-on-primary-container">
                      {sender.email}
                    </span>
                  ) : null}
                  <CopyButton
                    value={sender.email}
                    label="Copy sender address"
                    copiedMessage="Sender address copied"
                    showLabel={false}
                    variant="ghost"
                  />
                </span>
              ) : null}
            </div>
            {showEnvelope ? (
              <p className="mt-1 text-[12px] break-all text-ink-muted">
                Envelope-From: <span className="font-mono">{envelopeFrom}</span>
              </p>
            ) : null}
          </div>
          <p className="text-[12px] leading-[18px] text-ink-muted sm:text-right">
            <span className="sr-only">Received: </span>
            {formatDateTime(message.receivedAt)}
            <span className="block">{formatBytes(message.rawSizeBytes)} raw</span>
          </p>
        </div>
      </header>

      <div className="flex flex-1 flex-col gap-4 p-4 sm:p-6">
        <div
          role="tablist"
          aria-label="Message content views"
          className="inline-flex max-w-full flex-wrap gap-0.5 self-start rounded-2xl border bg-surface-container p-0.5"
        >
          {(
            [
              ["html", "Sanitized Preview"],
              ["text", "Plain Text"],
              ["headers", "Headers & Auth"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={`pm-btn h-8 rounded-[14px] px-3 text-[12px] font-medium focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-primary ${
                tab === id ? "bg-primary text-on-primary" : "text-ink-muted hover:text-ink"
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Heuristic OTP & link candidates */}
        {hasCandidates ? (
          <section
            aria-label="Heuristic OTP and verification link candidates"
            className="rounded-xl bg-surface-container p-4"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                <KeyRound aria-hidden="true" className="h-4 w-4 text-secondary" />
                Heuristic candidates — verify before using
              </p>
              <Badge tone="neutral">User-controlled only</Badge>
            </div>
            <p className="mt-1 text-[12px] text-ink-muted">
              Extracted automatically with heuristics; dates, phone numbers, or order IDs can appear
              by mistake. Links are never opened automatically.
            </p>

            {otps.length > 0 ? (
              <div className="mt-3 flex flex-wrap gap-2">
                {otps.map((otp, idx) => (
                  <div
                    key={`${otp.value}-${idx}`}
                    className="flex items-center gap-2 rounded-lg bg-surface-lowest px-3 py-2 border shadow-soft"
                  >
                    <div>
                      <p className="font-mono text-[15px] font-semibold tracking-[0.6px] text-primary">
                        {otp.value}
                      </p>
                      <p className="text-[11px] text-ink-muted">
                        {otp.confidence} · {otp.contextLabel}
                      </p>
                    </div>
                    <CopyButton
                      value={otp.value}
                      label="Copy"
                      copiedMessage={`Copied candidate ${otp.value}`}
                    />
                  </div>
                ))}
              </div>
            ) : null}

            {safeLinks.length > 0 ? (
              <ul className="mt-3 flex flex-col gap-2">
                {safeLinks.map((link, idx) => (
                  <li
                    key={`${link.url}-${idx}`}
                    className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-surface-lowest px-3 py-2 border shadow-soft"
                  >
                    <div className="min-w-0 flex-1">
                      {link.label ? (
                        <p className="text-[12px] font-semibold text-ink">{link.label}</p>
                      ) : null}
                      <p className="truncate font-mono text-[12px] text-ink-muted">{link.url}</p>
                    </div>
                    <div className="flex items-center gap-1.5">
                      <CopyButton
                        value={link.url}
                        label="Copy URL"
                        copiedMessage="Link copied to clipboard"
                      />
                      <a
                        href={link.url}
                        target="_blank"
                        rel="noopener noreferrer nofollow"
                        className="pm-btn inline-flex h-8 items-center gap-1 rounded-lg bg-surface-container px-2.5 text-[12px] font-semibold text-primary hover:bg-surface-high focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
                      >
                        Open
                        <ExternalLink aria-hidden="true" className="h-3 w-3" />
                      </a>
                    </div>
                  </li>
                ))}
              </ul>
            ) : null}
          </section>
        ) : null}

        {/* Attachment metadata strip */}
        {message.attachments.length > 0 ? (
          <section aria-label="Attachment metadata" className="rounded-xl bg-surface-low p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="flex items-center gap-1.5 text-[13px] font-semibold text-ink">
                <Paperclip aria-hidden="true" className="h-4 w-4 text-primary" />
                {message.attachments.length}{" "}
                {message.attachments.length === 1 ? "attachment" : "attachments"} (metadata only)
              </p>
              <span className="text-[12px] font-medium text-ink-muted">
                Attachment contents are not stored.
              </span>
            </div>
            <ul className="mt-2 flex flex-wrap gap-2">
              {message.attachments.map((attachment, idx) => (
                <li
                  key={`${attachment.filename ?? "unnamed"}-${idx}`}
                  className="rounded-lg bg-surface-lowest px-2.5 py-1.5 font-mono text-[12px] text-ink border shadow-soft"
                >
                  {attachment.filename ?? "(unnamed)"} ·{" "}
                  <span className="text-ink-muted">{attachment.contentType}</span> ·{" "}
                  <span className="text-primary">{formatBytes(attachment.sizeBytes)}</span>
                </li>
              ))}
            </ul>
          </section>
        ) : null}

        {/* Security view expanded auth summary */}
        {viewMode === "security" ? <AuthSummaryCard summary={message.authSummary} /> : null}

        {/* Tab content */}
        {tab === "html" ? (
          message.sanitizedHtml.trim().length > 0 ? (
            <div className="flex flex-col gap-2 lg:flex-1">
              <p className="text-[12px] text-ink-muted">
                Rendered inside a locked sandbox (
                <code className="font-mono">sandbox=&quot;&quot;</code>
                ). Scripts, forms, remote images, and remote styles are blocked.
              </p>
              {/* Changing srcDoc on a live frame adds a history entry, so Back would step through old
                  emails. A new key gives each one a fresh frame instead. */}
              <iframe
                key={`${message.id}-${isDark}`}
                sandbox=""
                srcDoc={srcDoc}
                referrerPolicy="no-referrer"
                title="Sanitized email preview"
                className="min-h-[420px] w-full flex-1 rounded-xl border bg-surface-lowest lg:min-h-[max(420px,70dvh)]"
              />
            </div>
          ) : (
            <Notice tone="info">
              This message does not include an HTML body. Switch to Plain Text to read it.
            </Notice>
          )
        ) : null}

        {tab === "text" ? (
          message.textBody.length > 0 ? (
            <pre className="mx-auto w-full max-w-[68ch] py-2 font-sans text-[15px] leading-[1.75] break-words whitespace-pre-wrap text-ink">
              {message.textBody}
            </pre>
          ) : (
            <Notice tone="info">No plain-text body was included in this message.</Notice>
          )
        ) : null}

        {tab === "headers" ? (
          <div className="flex flex-col gap-4">
            {viewMode !== "security" ? <AuthSummaryCard summary={message.authSummary} /> : null}
            <div className="overflow-x-auto rounded-xl bg-surface-low p-4">
              <p className="mb-2 text-[13px] font-semibold text-ink">Normalized headers</p>
              {message.headers.length > 0 ? (
                <table className="w-full text-left font-mono text-[12px]">
                  <tbody>
                    {message.headers.map((header, idx) => (
                      <tr key={`${header.name}-${idx}`} className="align-top">
                        <th className="py-1.5 pr-4 font-semibold whitespace-nowrap text-primary">
                          {header.name}
                        </th>
                        <td className="py-1.5 break-all text-ink-muted">{header.value}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              ) : (
                <p className="font-mono text-[12px] text-ink-muted">
                  No normalized headers stored.
                </p>
              )}
            </div>
          </div>
        ) : null}
      </div>

      <ConfirmDialog
        open={confirmDelete}
        title="Delete this message?"
        confirmLabel="Delete message"
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          setConfirmDelete(false);
          onDelete(message.id);
        }}
      >
        This permanently removes the message from the inbox. It cannot be undone.
      </ConfirmDialog>
    </article>
  );
}
