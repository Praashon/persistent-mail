import { z } from "zod";
import { requireActiveUser } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { exportInbox } from "@/lib/services/export";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const querySchema = z.object({
  format: z.enum(["json", "markdown"]).default("json"),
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
      format: url.searchParams.get("format") ?? undefined,
    });
    if (!parsedQuery.success) {
      throw new AppError(400, "INVALID_FORMAT", "Export format must be json or markdown.");
    }

    const result = await exportInbox({
      db: getDb(),
      env: getEnv(),
      inboxId: id,
      actorUserId: user.id,
      asOwner: false,
      format: parsedQuery.data.format,
    });

    return new Response(result.body, {
      status: 200,
      headers: {
        "Content-Type": result.contentType,
        "Content-Disposition": `attachment; filename="${result.filename}"`,
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    return jsonErrorResponse(err);
  }
}
