import { requireOwner } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonErrorResponse } from "@/lib/http/errors";
import { revokeInviteCode } from "@/lib/services/owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const owner = await requireOwner();
    const { id } = await context.params;
    const result = await revokeInviteCode(getDb(), getEnv(), owner.id, id);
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
