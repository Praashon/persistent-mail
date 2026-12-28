import { type KeyObject, createPrivateKey, sign } from "node:crypto";
import type { DbClient } from "@/lib/db/client";
import type { AppEnv } from "@/lib/env";
import { MAX_DEVICES } from "@/lib/services/devices";
import {
  type NotificationSource,
  type PushLimiter,
  buildNotificationText,
  createPushLimiter,
} from "@/lib/services/push";

const TOKEN_URL = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/firebase.messaging";
const DEADLINE_MS = 5_000;
const TOKEN_LIFETIME_SECONDS = 3_600;
const REFRESH_MARGIN_MS = 5 * 60_000;

export type FcmEnv = Pick<AppEnv, "FCM_PROJECT_ID" | "FCM_CLIENT_EMAIL" | "FCM_PRIVATE_KEY">;

export interface FcmConfig {
  projectId: string;
  clientEmail: string;
  privateKey: KeyObject;
}

/** Null turns Android push off. Like getPushConfig(), a mistake here must not stop mail. */
export function getFcmConfig(env: FcmEnv): FcmConfig | null {
  const { FCM_PROJECT_ID: projectId, FCM_CLIENT_EMAIL: clientEmail } = env;
  if (!projectId && !clientEmail && !env.FCM_PRIVATE_KEY) {
    return null;
  }
  try {
    // Hosting dashboards often keep the "\n" of the service account file as two characters.
    const privateKey = createPrivateKey(env.FCM_PRIVATE_KEY.replace(/\\n/g, "\n"));
    if (
      privateKey.asymmetricKeyType === "rsa" &&
      /^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(projectId) &&
      /^[^\s@]+@[^\s@]+$/.test(clientEmail)
    ) {
      return { projectId, clientEmail, privateKey };
    }
  } catch {
    // Not a private key. The error text could quote it, so only the event below is logged.
  }
  console.warn(JSON.stringify({ event: "fcm_config_invalid" }));
  return null;
}

let cachedAccess: { clientEmail: string; token: string; refreshAt: number } | null = null;

async function getAccessToken(config: FcmConfig, signal: AbortSignal): Promise<string> {
  if (cachedAccess?.clientEmail === config.clientEmail && Date.now() < cachedAccess.refreshAt) {
    return cachedAccess.token;
  }
  const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString("base64url");
  const issuedAt = Math.floor(Date.now() / 1_000);
  const unsigned = `${encode({ alg: "RS256", typ: "JWT" })}.${encode({
    iss: config.clientEmail,
    scope: SCOPE,
    aud: TOKEN_URL,
    iat: issuedAt,
    exp: issuedAt + TOKEN_LIFETIME_SECONDS,
  })}`;
  const signature = sign("RSA-SHA256", Buffer.from(unsigned), config.privateKey);
  const response = await fetch(TOKEN_URL, {
    method: "POST",
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: `${unsigned}.${signature.toString("base64url")}`,
    }),
    signal,
  });
  const body = (await response.json()) as { access_token?: unknown; expires_in?: unknown };
  if (!response.ok || typeof body.access_token !== "string") {
    throw new Error("FCM sign-in failed.");
  }
  const expiresIn = Number(body.expires_in);
  const ttlSeconds =
    Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn : TOKEN_LIFETIME_SECONDS;
  cachedAccess = {
    clientEmail: config.clientEmail,
    token: body.access_token,
    refreshAt: Date.now() + ttlSeconds * 1_000 - REFRESH_MARGIN_MS,
  };
  return cachedAccess.token;
}

type SendOutcome = "sent" | "expired" | "failed";

async function sendMessage(
  config: FcmConfig,
  accessToken: string,
  fcmToken: string,
  data: Record<string, string>,
  signal: AbortSignal,
): Promise<SendOutcome> {
  try {
    const response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${config.projectId}/messages:send`,
      {
        method: "POST",
        headers: { Authorization: `Bearer ${accessToken}`, "Content-Type": "application/json" },
        // shortcut: Google deprecated `token` in favor of `fid`; it accepts both kinds of ID for
        // now. Switch to `fid` when the Android app registers with Firebase installation IDs.
        body: JSON.stringify({
          message: { token: fcmToken, android: { priority: "HIGH" }, data },
        }),
        signal,
      },
    );
    if (response.ok) {
      return "sent";
    }
    if (response.status === 404) {
      return "expired";
    }
    if (response.status === 401) {
      cachedAccess = null; // The next email signs in again.
    }
    const { error } = (await response.json()) as {
      error?: { details?: { errorCode?: unknown }[] };
    };
    return error?.details?.some((detail) => detail.errorCode === "UNREGISTERED")
      ? "expired"
      : "failed";
  } catch {
    return "failed";
  }
}

interface FcmTargetRow extends NotificationSource {
  id: string;
  user_id: string;
  fcm_token: string;
}

/**
 * Tells the account's paired phones about a stored message. Best effort, like notifyNewMessage():
 * it never throws and never retries, and it logs counts only.
 */
export async function notifyFcmDevices(
  db: DbClient,
  config: FcmConfig,
  message: { messageId: string; inboxId: string },
  allowPush: PushLimiter = createPushLimiter(db),
): Promise<void> {
  try {
    const { rows } = await db.query<FcmTargetRow>(
      `
        SELECT d.id, d.user_id, d.fcm_token, d.hide_details, m.envelope_from, m.sender, m.subject
        FROM messages m
        JOIN inboxes i ON i.id = m.inbox_id AND i.status = 'active'
        JOIN users u ON u.id = i.user_id AND u.status = 'active'
        JOIN device_tokens d ON d.user_id = u.id
          AND d.revoked_at IS NULL AND d.fcm_token IS NOT NULL
        WHERE m.id = $1
        ORDER BY d.created_at DESC, d.id
        LIMIT $2
      `,
      [message.messageId, MAX_DEVICES],
    );
    const [first] = rows;
    if (!first) {
      return;
    }
    if (!(await allowPush(first.user_id))) {
      console.info(JSON.stringify({ event: "fcm_skipped", reason: "rate_limited" }));
      return;
    }

    // One deadline covers signing in and every send.
    const signal = AbortSignal.timeout(DEADLINE_MS);
    const accessToken = await getAccessToken(config, signal);
    const outcomes = await Promise.all(
      rows.map((row) =>
        sendMessage(
          config,
          accessToken,
          row.fcm_token,
          {
            inboxId: message.inboxId,
            messageId: message.messageId,
            ...buildNotificationText(row),
          },
          signal,
        ),
      ),
    );

    const expired = rows.filter((_row, index) => outcomes[index] === "expired");
    if (expired.length > 0) {
      // Matching the token too keeps one that the phone replaced in the meantime.
      await db.query(
        `
          UPDATE device_tokens d
          SET fcm_token = NULL, updated_at = NOW()
          FROM unnest($1::uuid[], $2::text[]) AS gone (id, fcm_token)
          WHERE d.id = gone.id AND d.fcm_token = gone.fcm_token
        `,
        [expired.map((row) => row.id), expired.map((row) => row.fcm_token)],
      );
    }
    const sent = outcomes.filter((outcome) => outcome === "sent").length;
    console.info(
      JSON.stringify({
        event: "fcm_sent",
        sent,
        expired: expired.length,
        failed: rows.length - sent - expired.length,
      }),
    );
  } catch {
    console.warn(JSON.stringify({ event: "fcm_failed" }));
  }
}
