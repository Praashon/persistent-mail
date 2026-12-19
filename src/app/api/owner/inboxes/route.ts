import { z } from "zod";
import { requireOwner } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { listAllInboxesForOwner } from "@/lib/services/inboxes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  includeDeleted: z.enum(["true", "false"]).optional(),
});

export async function GET(request: Request): Promise<Response> {
  try {
    const owner = await requireOwner();
    const url = new URL(request.url);
    const parsedQuery = querySchema.safeParse({
      includeDeleted: url.searchParams.get("includeDeleted") ?? undefined,
    });
    if (!parsedQuery.success) {
      throw new AppError(400, "INVALID_QUERY", "Invalid includeDeleted query parameter.");
    }

    const env = getEnv();
    const inboxes = await listAllInboxesForOwner(getDb(), env, owner.id, {
      includeDeleted: parsedQuery.data.includeDeleted === "true",
    });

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
