import { requireOwner } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { deleteInviteRequest, resolveInviteRequest } from "@/lib/services/owner";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const resolveRequestSchema = z.object({
  status: z.enum(["approved", "declined"]),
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

    const parsed = resolveRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(400, "VALIDATION_ERROR", "Status must be 'approved' or 'declined'.");
    }

    const request = await resolveInviteRequest(getDb(), getEnv(), owner.id, id, parsed.data.status);
    return Response.json(
      { request },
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

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const owner = await requireOwner();
    const { id } = await context.params;
    const result = await deleteInviteRequest(getDb(), getEnv(), owner.id, id);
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
