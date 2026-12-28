import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonErrorResponse } from "@/lib/http/errors";
import { getFcmConfig, notifyFcmDevices } from "@/lib/services/fcm";
import {
  type InboundWebhookResult,
  processInboundEmailWebhook,
} from "@/lib/services/inbound-email";
import { createPushLimiter, getPushConfig, notifyNewMessage } from "@/lib/services/push";
import { after } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

function methodNotAllowed(): Response {
  return Response.json(
    {
      error: {
        code: "METHOD_NOT_ALLOWED",
        message: "Method not allowed.",
        retryable: false,
      },
    },
    {
      status: 405,
      headers: {
        Allow: "POST",
        "Cache-Control": "no-store",
      },
    },
  );
}

/** Runs after the response is sent. The message is stored by now, so nothing here may fail it. */
function schedulePush(message: InboundWebhookResult): void {
  try {
    const webPush = getPushConfig(getEnv());
    const fcm = getFcmConfig(getEnv());
    if (webPush || fcm) {
      after(async () => {
        const db = getDb();
        const allowPush = createPushLimiter(db);
        await Promise.all([
          webPush && notifyNewMessage(db, webPush, message, undefined, allowPush),
          fcm && notifyFcmDevices(db, fcm, message, allowPush),
        ]);
      });
    }
  } catch {
    console.warn(JSON.stringify({ event: "push_not_scheduled" }));
  }
}

export async function POST(request: Request): Promise<Response> {
  try {
    const result = await processInboundEmailWebhook(request, {
      db: getDb(),
      env: getEnv(),
    });
    schedulePush(result);
    return Response.json(
      {
        ok: true,
        id: result.messageId,
        bodyTruncated: result.bodyTruncated,
      },
      {
        status: 201,
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    return jsonErrorResponse(error);
  }
}

export async function GET(): Promise<Response> {
  return methodNotAllowed();
}

export async function PUT(): Promise<Response> {
  return methodNotAllowed();
}

export async function PATCH(): Promise<Response> {
  return methodNotAllowed();
}

export async function DELETE(): Promise<Response> {
  return methodNotAllowed();
}
