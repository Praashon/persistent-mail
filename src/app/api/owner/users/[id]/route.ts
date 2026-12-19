import { requireOwner } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { updateUserStatus } from "@/lib/services/owner";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const updateUserStatusSchema = z.object({
  status: z.enum(["active", "disabled"]),
});

export async function PATCH(
  req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const owner = await requireOwner();
    const { id } = await context.params;

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new AppError(400, "INVALID_JSON", "Request body must be valid JSON.");
    }

    const parsed = updateUserStatusSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Status must be 'active' or 'disabled'.");
    }

    const user = await updateUserStatus(getDb(), getEnv(), owner.id, id, parsed.data.status);
    return Response.json(
      { user },
      {
        status: 200,
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
