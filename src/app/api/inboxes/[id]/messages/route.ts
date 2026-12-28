import { z } from "zod";
import { requireActiveUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { clearInboxMessages, getInboxMessages } from "@/lib/services/inboxes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  cursor: z.string().min(1).max(256).optional(),
  limit: z.coerce.number().int().min(1).max(100).optional(),
});

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(request: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireActiveUser();
    const { id } = await context.params;
    const url = new URL(request.url);
    const parsedQuery = querySchema.safeParse({
      cursor: url.searchParams.get("cursor") ?? undefined,
      limit: url.searchParams.get("limit") ?? undefined,
    });
    if (!parsedQuery.success) {
      throw new AppError(400, "INVALID_QUERY", "Invalid pagination query parameters.");
    }

    const page = await getInboxMessages({
      db: getDb(),
      env: getEnv(),
      inboxId: id,
      actorUserId: user.id,
      asOwner: false,
      cursor: parsedQuery.data.cursor,
      limit: parsedQuery.data.limit,
    });

    return Response.json(page, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

export async function DELETE(_request: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireActiveUser();
    const { id } = await context.params;
    const result = await clearInboxMessages({
      db: getDb(),
      env: getEnv(),
      inboxId: id,
      actorUserId: user.id,
      asOwner: false,
    });

    return Response.json(result, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (err) {
    return jsonErrorResponse(err);
  }
}
