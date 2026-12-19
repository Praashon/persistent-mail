import { requireActiveUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonErrorResponse } from "@/lib/http/errors";
import { createInbox, listUserInboxes } from "@/lib/services/inboxes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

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

export async function POST(): Promise<Response> {
  try {
    const user = await requireActiveUser();
    const env = getEnv();
    const db = getDb();
    const inbox = await createInbox(db, env, user.id);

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
