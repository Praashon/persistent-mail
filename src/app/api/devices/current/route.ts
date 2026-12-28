import { requireDeviceSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { jsonErrorResponse } from "@/lib/http/errors";
import { revokeDevice } from "@/lib/services/devices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lets a device sign itself out. */
export async function DELETE(): Promise<Response> {
  try {
    const user = await requireDeviceSession();
    await revokeDevice(getDb(), user.id, user.deviceId);
    return Response.json(
      { revoked: true },
      { status: 200, headers: { "Cache-Control": "no-store" } },
    );
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
