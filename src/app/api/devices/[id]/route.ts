import { requireWebSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { jsonErrorResponse } from "@/lib/http/errors";
import { revokeDevice } from "@/lib/services/devices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Signs a paired device out for good. */
export async function DELETE(
  _req: Request,
  context: { params: Promise<{ id: string }> },
): Promise<Response> {
  try {
    const user = await requireWebSession();
    const { id } = await context.params;
    await revokeDevice(getDb(), user.id, id);
    return Response.json(
      { revoked: true },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
