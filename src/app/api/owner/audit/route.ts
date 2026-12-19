import { requireOwner } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { listAuditEvents } from "@/lib/services/owner";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const auditLimitSchema = z.coerce.number().int().min(1).max(100);

export async function GET(req: Request): Promise<Response> {
  try {
    await requireOwner();
    const url = new URL(req.url);
    const cursor = url.searchParams.get("cursor");
    const limitParam = url.searchParams.get("limit");

    let limit: number | undefined;
    if (limitParam !== null && limitParam !== "") {
      const parsedLimit = auditLimitSchema.safeParse(limitParam);
      if (!parsedLimit.success) {
        throw new AppError(400, "INVALID_LIMIT", "Limit must be an integer between 1 and 100.");
      }
      limit = parsedLimit.data;
    }

    const result = await listAuditEvents(getDb(), { cursor, limit });
    return Response.json(result, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
