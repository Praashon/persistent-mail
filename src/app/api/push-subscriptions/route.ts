import { z } from "zod";
import { requireActiveUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { RATE_LIMIT_PRESETS, consumeRateLimit } from "@/lib/security/rate-limit";
import {
  deletePushSubscriptions,
  getPushConfig,
  listPushDevices,
  pushEndpointSchema,
  pushSubscriptionSchema,
  savePushSubscription,
} from "@/lib/services/push";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const deleteSchema = z.union([
  z.object({ endpoint: pushEndpointSchema }).strict(),
  z.object({ all: z.literal(true) }).strict(),
]);

const noStore = { "Cache-Control": "no-store" };

async function readBody<T extends z.ZodTypeAny>(req: Request, schema: T): Promise<z.output<T>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new AppError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(400, "VALIDATION_ERROR", "The push subscription is not valid.");
  }
  return parsed.data;
}

/** Lists the account's devices without revealing their push addresses. */
export async function GET(): Promise<Response> {
  try {
    const user = await requireActiveUser();
    const devices = await listPushDevices(getDb(), user.id);
    return Response.json({ devices }, { status: 200, headers: noStore });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}

/** Registers this device, or updates it. */
export async function POST(req: Request): Promise<Response> {
  try {
    const user = await requireActiveUser();
    if (!getPushConfig(getEnv())) {
      throw new AppError(
        503,
        "PUSH_NOT_CONFIGURED",
        "Background notifications are not set up on this deployment.",
      );
    }
    const subscription = await readBody(req, pushSubscriptionSchema);
    const db = getDb();
    const limit = await consumeRateLimit(db, {
      ...RATE_LIMIT_PRESETS.push_subscribe,
      identifierHash: user.id,
    });
    if (!limit.allowed) {
      const seconds = Math.max(1, Math.ceil((limit.resetAt.getTime() - Date.now()) / 1_000));
      throw new AppError(429, "RATE_LIMITED", "Too many changes. Please try again later.", true, {
        "Retry-After": String(seconds),
      });
    }
    await savePushSubscription(db, user.id, subscription);
    return Response.json({ subscribed: true }, { status: 200, headers: noStore });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}

/** Removes one device or all of them. Never rate-limited: turning push off must always work. */
export async function DELETE(req: Request): Promise<Response> {
  try {
    const user = await requireActiveUser();
    const target = await readBody(req, deleteSchema);
    const removed = await deletePushSubscriptions(
      getDb(),
      user.id,
      "endpoint" in target ? target.endpoint : undefined,
    );
    return Response.json({ removed }, { status: 200, headers: noStore });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
