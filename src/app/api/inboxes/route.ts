import { requireActiveUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { createInbox, listUserInboxes } from "@/lib/services/inboxes";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createInboxSchema = z.object({ localPart: z.string().trim().max(64).optional() }).strict();

/** An empty body asks for a random address. */
async function readCreateInboxBody(req: Request): Promise<z.infer<typeof createInboxSchema>> {
  const text = await req.text();
  if (text.trim().length === 0) {
    return {};
  }
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw new AppError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = createInboxSchema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(
      400,
      "VALIDATION_ERROR",
      "Request body may only contain localPart, a string of at most 64 characters.",
    );
  }
  return parsed.data;
}

export async function GET(): Promise<Response> {
  try {
    const user = await requireActiveUser();
    const env = getEnv();
    const db = getDb();
    const inboxes = await listUserInboxes(db, env, user.id);

    return Response.json(
      {
        inboxes,
        maxInboxesPerAccount: env.MAX_INBOXES_PER_ACCOUNT,
        maxActiveInboxesGlobal: env.MAX_ACTIVE_INBOXES_GLOBAL,
        maxMessagesPerInbox: env.MAX_MESSAGES_PER_INBOX,
      },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

export async function POST(req: Request): Promise<Response> {
  try {
    const user = await requireActiveUser();
    const { localPart } = await readCreateInboxBody(req);
    const env = getEnv();
    const db = getDb();
    const inbox = await createInbox(db, env, user.id, { localPart });

    return Response.json(
      { inbox },
      {
        status: 201,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (err) {
    return jsonErrorResponse(err);
  }
}
