import type { DbClient } from "@/lib/db/client";
import { AppError } from "@/lib/http/errors";
import { recordAuditEvent } from "@/lib/security/audit";
import { RATE_LIMIT_PRESETS, consumeRateLimit } from "@/lib/security/rate-limit";
import {
  type InboxEnv,
  type InboxSummary,
  type MessageDetail,
  assertValidUuid,
  loadAccessibleInbox,
  mapMessageDetailRow,
} from "./inboxes";

export type ExportFormat = "json" | "markdown";

export interface ExportInboxResult {
  contentType: string;
  filename: string;
  body: string;
  messageCount: number;
}

interface ExportMessageRow extends Record<string, unknown> {
  id: string;
  inbox_id: string;
  received_at: Date | string;
  envelope_from: string | null;
  sender: string | null;
  subject: string | null;
  headers_json: unknown;
  auth_summary_json: unknown;
  text_body: string;
  sanitized_html: string;
  body_truncated: boolean;
  attachments_json: unknown;
  extracted_candidates_json: unknown;
  raw_size_bytes: number | string;
}

const HEURISTIC_DISCLAIMER =
  "OTP codes and verification links listed in this export are automated heuristic candidates, not verified security data. Attachment bytes are never stored; metadata only.";

function buildSafeFilename(localPart: string, exportedAt: string, format: ExportFormat): string {
  const safeLocal = localPart.toLowerCase().replace(/[^a-z0-9]/g, "") || "inbox";
  const dateStamp = exportedAt.slice(0, 10).replace(/[^0-9-]/g, "");
  const extension = format === "json" ? "json" : "md";
  return `persistent-mail-${safeLocal}-${dateStamp}.${extension}`;
}

function escapeInlineMarkdown(value: string): string {
  return value.replaceAll("\r", " ").replaceAll("\n", " ").replaceAll("`", "'");
}

function makeCodeFence(content: string): string {
  let longest = 2;
  const matches = content.match(/`+/g);
  if (matches) {
    for (const run of matches) {
      if (run.length > longest) {
        longest = run.length;
      }
    }
  }
  return "`".repeat(longest + 1);
}

function summarizeSanitizedHtml(html: string): string {
  if (html.length === 0) {
    return "none";
  }
  const bytes = Buffer.byteLength(html, "utf8");
  return `present (${bytes} bytes; omitted from Markdown body, available in JSON export)`;
}

function htmlToPlainTextSummary(html: string): string {
  return html
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|tr|h[1-6])>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function formatJsonExport(
  inbox: InboxSummary,
  messages: MessageDetail[],
  exportedAt: string,
): string {
  return JSON.stringify(
    {
      exportedAt,
      notice: HEURISTIC_DISCLAIMER,
      inbox: {
        id: inbox.id,
        address: inbox.address,
        status: inbox.status,
        createdAt: inbox.createdAt,
        deletedAt: inbox.deletedAt,
        messageCount: messages.length,
        maxMessages: inbox.maxMessages,
        evictionWarning: inbox.evictionWarning,
      },
      messages: messages.map((message) => ({
        id: message.id,
        receivedAt: message.receivedAt,
        envelopeFrom: message.envelopeFrom,
        sender: message.sender,
        subject: message.subject,
        authSummary: message.authSummary,
        headers: message.headers,
        textBody: message.textBody,
        sanitizedHtml: message.sanitizedHtml,
        bodyTruncated: message.bodyTruncated,
        rawSizeBytes: message.rawSizeBytes,
        attachments: message.attachments,
        extractedCandidates: message.extractedCandidates,
      })),
    },
    null,
    2,
  );
}

function formatMarkdownExport(
  inbox: InboxSummary,
  messages: MessageDetail[],
  exportedAt: string,
): string {
  const lines: string[] = [
    `# Persistent Mail Export: ${escapeInlineMarkdown(inbox.address)}`,
    "",
    `- **Inbox ID:** \`${inbox.id}\``,
    `- **Status:** ${inbox.status}`,
    `- **Exported At:** ${exportedAt}`,
    `- **Messages Exported:** ${messages.length} / ${inbox.maxMessages}`,
    `- **Eviction Warning:** ${inbox.evictionWarning ? "yes (approaching or at retention limit)" : "no"}`,
    "",
    `> **Notice:** ${HEURISTIC_DISCLAIMER}`,
    "",
  ];

  if (messages.length === 0) {
    lines.push("_No retained messages in this inbox._", "");
    return lines.join("\n");
  }

  for (const [index, message] of messages.entries()) {
    const subject = escapeInlineMarkdown(message.subject ?? "(no subject)");
    const sender = escapeInlineMarkdown(message.sender ?? message.envelopeFrom ?? "(unknown)");
    const authStatus = message.authSummary.available
      ? `SPF: ${message.authSummary.spf ?? "n/a"}, DKIM: ${message.authSummary.dkim ?? "n/a"}, DMARC: ${message.authSummary.dmarc ?? "n/a"} (informational only)`
      : `unavailable (${message.authSummary.reason ?? "missing"}; informational only)`;

    lines.push(`## ${index + 1}. ${subject}`);
    lines.push("");
    lines.push(`- **Message ID:** \`${message.id}\``);
    lines.push(`- **Received At:** ${message.receivedAt}`);
    lines.push(`- **From:** ${sender}`);
    if (message.envelopeFrom) {
      lines.push(`- **Envelope From:** ${escapeInlineMarkdown(message.envelopeFrom)}`);
    }
    lines.push(`- **Raw Size:** ${message.rawSizeBytes} bytes`);
    lines.push(`- **Body Truncated:** ${message.bodyTruncated ? "yes" : "no"}`);
    lines.push(`- **Authentication Summary:** ${authStatus}`);
    lines.push(`- **Sanitized HTML Summary:** ${summarizeSanitizedHtml(message.sanitizedHtml)}`);

    if (message.attachments.length > 0) {
      lines.push("- **Attachments (metadata only — bytes not stored):**");
      for (const att of message.attachments) {
        const name = escapeInlineMarkdown(att.filename ?? "(unnamed)");
        const type = escapeInlineMarkdown(att.contentType);
        lines.push(`  - ${name} (${type}, ${att.sizeBytes} bytes)`);
      }
    } else {
      lines.push("- **Attachments:** none");
    }

    const { otps, links } = message.extractedCandidates;
    if (otps.length > 0 || links.length > 0) {
      lines.push("- **Heuristic Candidates (verify manually):**");
      for (const otp of otps) {
        lines.push(
          `  - OTP candidate (${otp.confidence}, heuristic): \`${escapeInlineMarkdown(otp.value)}\` — ${escapeInlineMarkdown(otp.contextLabel)}`,
        );
      }
      for (const link of links) {
        lines.push(`  - Link candidate (heuristic): ${escapeInlineMarkdown(link.url)}`);
      }
    }

    lines.push("");
    lines.push("### Body");
    lines.push("");
    const bodyText =
      message.textBody.length > 0
        ? message.textBody
        : message.sanitizedHtml.length > 0
          ? htmlToPlainTextSummary(message.sanitizedHtml)
          : "";

    if (bodyText.length > 0) {
      const fence = makeCodeFence(bodyText);
      lines.push(`${fence}text`);
      lines.push(bodyText);
      lines.push(fence);
    } else {
      lines.push("_Empty message body._");
    }
    lines.push("");
  }

  return lines.join("\n");
}

export async function exportInbox(params: {
  db: DbClient;
  env: InboxEnv;
  inboxId: string;
  actorUserId: string;
  asOwner: boolean;
  format: ExportFormat;
  now?: Date;
}): Promise<ExportInboxResult> {
  const validInboxId = assertValidUuid(params.inboxId, "inbox");
  const validActorUserId = assertValidUuid(params.actorUserId, "user");
  if (params.format !== "json" && params.format !== "markdown") {
    throw new AppError(400, "INVALID_FORMAT", "Export format must be json or markdown.");
  }

  const now = params.now ?? new Date();
  const exportedAt = now.toISOString();

  const rateLimit = await consumeRateLimit(params.db, {
    ...RATE_LIMIT_PRESETS.export,
    identifierHash: validActorUserId,
    now,
  });
  if (!rateLimit.allowed) {
    const retryAfterSeconds = Math.max(
      1,
      Math.ceil((rateLimit.resetAt.getTime() - now.getTime()) / 1_000),
    );
    throw new AppError(
      429,
      "RATE_LIMITED",
      "Too many export requests. Please wait a moment and try again.",
      true,
      { "Retry-After": String(retryAfterSeconds) },
    );
  }

  return params.db.withTransaction(async (tx) => {
    const inbox = await loadAccessibleInbox(tx, params.env, {
      inboxId: validInboxId,
      actorUserId: validActorUserId,
      asOwner: params.asOwner,
      includeMessageCount: true,
    });

    const result = await tx.query<ExportMessageRow>(
      `
        SELECT
          id,
          inbox_id,
          received_at,
          envelope_from,
          sender,
          subject,
          headers_json,
          auth_summary_json,
          text_body,
          sanitized_html,
          body_truncated,
          attachments_json,
          extracted_candidates_json,
          raw_size_bytes
        FROM messages
        WHERE inbox_id = $1
        ORDER BY received_at DESC, id DESC
        LIMIT $2
      `,
      [validInboxId, params.env.MAX_MESSAGES_PER_INBOX],
    );

    const messages = result.rows.map((row) => mapMessageDetailRow(row));

    if (params.asOwner) {
      await recordAuditEvent(tx, {
        actorUserId: validActorUserId,
        action: "owner.inbox_exported",
        targetType: "inbox",
        targetId: inbox.id,
        metadata: {
          format: params.format,
          messageCount: messages.length,
          ownerUserId: inbox.userId,
        },
      });
    }

    const body =
      params.format === "json"
        ? formatJsonExport(inbox, messages, exportedAt)
        : formatMarkdownExport(inbox, messages, exportedAt);

    return {
      contentType:
        params.format === "json"
          ? "application/json; charset=utf-8"
          : "text/markdown; charset=utf-8",
      filename: buildSafeFilename(inbox.localPart, exportedAt, params.format),
      body,
      messageCount: messages.length,
    };
  });
}
