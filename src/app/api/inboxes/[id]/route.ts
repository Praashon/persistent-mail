import { requireActiveUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonErrorResponse } from "@/lib/http/errors";
import { deleteInbox, getInboxSummary } from "@/lib/services/inboxes";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

interface RouteContext {
  params: Promise<{ id: string }>;
}

export async function GET(_request: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireActiveUser();
    const { id } = await context.params;
    const inbox = await getInboxSummary({
      db: getDb(),
      env: getEnv(),
      inboxId: id,
      actorUserId: user.id,
      asOwner: false,
    });

    return Response.json(
      { inbox },
      {
        status: 200,
        headers: { "Cache-Control": "no-store" },
      },
    );
  } catch (err) {
    return jsonErrorResponse(err);
  }
}

export async function DELETE(_request: Request, context: RouteContext): Promise<Response> {
  try {
    const user = await requireActiveUser();
    const { id } = await context.params;
    const result = await deleteInbox({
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
