import { createHash, randomUUID } from "node:crypto";
// Version 4 has named exports only, although its type package still declares a default one.
import { sendNotification } from "web-push";
import { z } from "zod";
import { parseSenderDisplay } from "@/components/inbox/sender-utils";
import type { DbClient } from "@/lib/db/client";
import type { AppEnv } from "@/lib/env";
import { AppError } from "@/lib/http/errors";
import { RATE_LIMIT_PRESETS, consumeRateLimit } from "@/lib/security/rate-limit";

export const MAX_PUSH_DEVICES = 10;
const SEND_TIMEOUT_MS = 5_000;
const TTL_SECONDS = 86_400;
const MAX_TITLE_LENGTH = 100;
const MAX_BODY_LENGTH = 200;

const PUSH_HOSTS = ["fcm.googleapis.com"];
const PUSH_HOST_SUFFIXES = [".push.services.mozilla.com", ".push.apple.com", ".notify.windows.com"];

/**
 * Returns the normalized endpoint, or null unless it belongs to a known push service. The server
 * sends requests to this address, so anything else could point it at other systems.
 */
export function parsePushEndpoint(raw: string): string | null {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return null;
  }
  const knownHost =
    PUSH_HOSTS.includes(url.hostname) ||
    PUSH_HOST_SUFFIXES.some((suffix) => url.hostname.endsWith(suffix));
  if (url.protocol !== "https:" || url.port || url.username || url.password || !knownHost) {
    return null;
  }
  return url.href.length <= 2048 ? url.href : null;
}

export const pushEndpointSchema = z
  .string()
  .max(2048)
  .transform((raw, ctx) => {
    const endpoint = parsePushEndpoint(raw);
    if (!endpoint) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: "is not a supported push service" });
      return z.NEVER;
    }
    return endpoint;
  });

const base64Url = z.string().regex(/^[A-Za-z0-9_-]+$/);

/** Key lengths match the CHECK constraints in 0002_push_subscriptions.sql. */
export const pushSubscriptionSchema = z
  .object({
    endpoint: pushEndpointSchema,
    keys: z
      .object({ p256dh: base64Url.min(80).max(100), auth: base64Url.min(16).max(40) })
      .strict(),
    hideDetails: z.boolean().default(false),
  })
  .strict();

export type PushEnv = Pick<AppEnv, "VAPID_PUBLIC_KEY" | "VAPID_PRIVATE_KEY" | "VAPID_SUBJECT">;

export interface PushConfig {
  publicKey: string;
  privateKey: string;
  subject: string;
}

/**
 * Null turns push off. Incomplete keys only log a warning here instead of failing environment
 * validation, because that would also stop incoming mail.
 */
export function getPushConfig(env: PushEnv): PushConfig | null {
  const {
    VAPID_PUBLIC_KEY: publicKey,
    VAPID_PRIVATE_KEY: privateKey,
    VAPID_SUBJECT: subject,
  } = env;
  if (!publicKey && !privateKey && !subject) {
    return null;
  }
  if (
    !/^[A-Za-z0-9_-]{87}$/.test(publicKey) ||
    !/^[A-Za-z0-9_-]{43}$/.test(privateKey) ||
    !/^(https:\/\/|mailto:)\S+$/.test(subject)
  ) {
    console.warn(JSON.stringify({ event: "push_config_invalid" }));
    return null;
  }
  return { publicKey, privateKey, subject };
}

/** Adds this device, or updates its keys and preference when it is already registered. */
export async function savePushSubscription(
  db: DbClient,
  userId: string,
  subscription: z.infer<typeof pushSubscriptionSchema>,
): Promise<void> {
  const { endpoint, keys, hideDetails } = subscription;
  await db.withTransaction(async (tx) => {
    // Locking the user row keeps the device limit exact when two devices register at once.
    await tx.query("SELECT id FROM users WHERE id = $1 FOR UPDATE", [userId]);
    const others = await tx.query<{ count: number }>(
      "SELECT COUNT(*)::int AS count FROM push_subscriptions WHERE user_id = $1 AND endpoint <> $2",
      [userId, endpoint],
    );
    if (Number(others.rows[0]?.count ?? 0) >= MAX_PUSH_DEVICES) {
      throw new AppError(
        409,
        "PUSH_DEVICE_LIMIT",
        `Background notifications are already on for ${MAX_PUSH_DEVICES} devices.`,
      );
    }
    const saved = await tx.query(
      `
        INSERT INTO push_subscriptions (id, user_id, endpoint, p256dh, auth, hide_details)
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (endpoint) DO UPDATE
          SET p256dh = EXCLUDED.p256dh,
              auth = EXCLUDED.auth,
              hide_details = EXCLUDED.hide_details,
              updated_at = NOW()
          WHERE push_subscriptions.user_id = EXCLUDED.user_id
        RETURNING id
      `,
      [randomUUID(), userId, endpoint, keys.p256dh, keys.auth, hideDetails],
    );
    if (saved.rows.length === 0) {
      throw new AppError(
        409,
        "PUSH_SUBSCRIPTION_CONFLICT",
        "This device is registered to another account.",
      );
    }
  });
}

/** Lists devices by a hash of their address, which lets a browser recognize only itself. */
export async function listPushDevices(
  db: DbClient,
  userId: string,
): Promise<{ id: string; hideDetails: boolean }[]> {
  const { rows } = await db.query<{ endpoint: string; hide_details: boolean }>(
    `
      SELECT endpoint, hide_details
      FROM push_subscriptions
      WHERE user_id = $1
      ORDER BY created_at DESC, id
      LIMIT $2
    `,
    [userId, MAX_PUSH_DEVICES],
  );
  return rows.map((row) => ({
    id: createHash("sha256").update(row.endpoint).digest("hex"),
    hideDetails: row.hide_details,
  }));
}

/** Removes one device, or every device of the account when no endpoint is given. */
export async function deletePushSubscriptions(
  db: DbClient,
  userId: string,
  endpoint?: string,
): Promise<number> {
  const result = await db.query(
    `
      DELETE FROM push_subscriptions
      WHERE user_id = $1 AND ($2::text IS NULL OR endpoint = $2::text)
      RETURNING id
    `,
    [userId, endpoint ?? null],
  );
  return result.rows.length;
}

export interface NotificationSource extends Record<string, unknown> {
  hide_details: boolean;
  envelope_from: string | null;
  sender: string | null;
  subject: string | null;
}

interface PushTargetRow extends NotificationSource {
  id: string;
  user_id: string;
  endpoint: string;
  p256dh: string;
  auth: string;
}

export type SendPush = (
  target: { endpoint: string; keys: { p256dh: string; auth: string } },
  payload: string,
  config: PushConfig,
) => Promise<unknown>;

const sendWebPush: SendPush = (target, payload, config) =>
  sendNotification(target, payload, {
    vapidDetails: config,
    TTL: TTL_SECONDS,
    urgency: "high",
    timeout: SEND_TIMEOUT_MS,
  });

/** The library's own timeout only covers an idle socket, so this bounds the whole request. */
async function withDeadline<T>(work: Promise<T>): Promise<T> {
  let timer: NodeJS.Timeout | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => reject(new Error("Push timed out.")), SEND_TIMEOUT_MS);
  });
  try {
    return await Promise.race([work, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

// By character, so that an emoji is never cut in half.
const shorten = (value: string, max: number) => {
  const characters = Array.from(value);
  return characters.length > max ? `${characters.slice(0, max - 1).join("")}…` : value;
};

/** What a notification says, or nothing personal when the device hides details. */
export function buildNotificationText(row: NotificationSource): { title: string; body: string } {
  if (row.hide_details) {
    return { title: "New email", body: "" };
  }
  return {
    title: shorten(parseSenderDisplay(row.sender, row.envelope_from).name, MAX_TITLE_LENGTH),
    body: shorten(row.subject?.trim() || "(No subject)", MAX_BODY_LENGTH),
  };
}

function buildPayload(row: PushTargetRow, message: { messageId: string; inboxId: string }): string {
  return JSON.stringify({
    ...buildNotificationText(row),
    url: `/inboxes/${message.inboxId}`,
    tag: message.messageId,
  });
}

export type PushLimiter = (userId: string) => Promise<boolean>;

/** One limiter per message: browsers and phones share it, so an email counts only once. */
export function createPushLimiter(db: DbClient): PushLimiter {
  let decision: Promise<boolean> | undefined;
  return (userId) =>
    (decision ??= consumeRateLimit(db, {
      ...RATE_LIMIT_PRESETS.push_send,
      identifierHash: userId,
    }).then((limit) => limit.allowed));
}

/**
 * Tells the account's devices about a stored message. Best effort: it never throws and never
 * retries, and it logs counts only, because push errors contain device addresses.
 */
export async function notifyNewMessage(
  db: DbClient,
  config: PushConfig,
  message: { messageId: string; inboxId: string },
  send: SendPush = sendWebPush,
  allowPush: PushLimiter = createPushLimiter(db),
): Promise<void> {
  try {
    const { rows } = await db.query<PushTargetRow>(
      `
        SELECT p.id, p.user_id, p.endpoint, p.p256dh, p.auth, p.hide_details,
               m.envelope_from, m.sender, m.subject
        FROM messages m
        JOIN inboxes i ON i.id = m.inbox_id AND i.status = 'active'
        JOIN users u ON u.id = i.user_id AND u.status = 'active'
        JOIN push_subscriptions p ON p.user_id = u.id
        WHERE m.id = $1
        ORDER BY p.created_at DESC, p.id
        LIMIT $2
      `,
      [message.messageId, MAX_PUSH_DEVICES],
    );
    const [first] = rows;
    if (!first) {
      return;
    }

    if (!(await allowPush(first.user_id))) {
      console.info(JSON.stringify({ event: "push_skipped", reason: "rate_limited" }));
      return;
    }

    const results = await Promise.allSettled(
      rows.map(async (row) => {
        // Checked again because the row may predate a change to the allowlist.
        const endpoint = parsePushEndpoint(row.endpoint);
        if (!endpoint) {
          throw new Error("Unsupported push endpoint.");
        }
        const target = { endpoint, keys: { p256dh: row.p256dh, auth: row.auth } };
        await withDeadline(send(target, buildPayload(row, message), config));
      }),
    );

    const expired = rows.filter((_row, index) => {
      const result = results[index];
      const status =
        result?.status === "rejected"
          ? (result.reason as { statusCode?: unknown } | null)?.statusCode
          : undefined;
      return status === 404 || status === 410;
    });
    if (expired.length > 0) {
      await db.query("DELETE FROM push_subscriptions WHERE id = ANY($1::uuid[])", [
        expired.map((row) => row.id),
      ]);
    }
    const sent = results.filter((result) => result.status === "fulfilled").length;
    console.info(
      JSON.stringify({
        event: "push_sent",
        sent,
        expired: expired.length,
        failed: rows.length - sent - expired.length,
      }),
    );
  } catch {
    console.warn(JSON.stringify({ event: "push_failed" }));
  }
}
