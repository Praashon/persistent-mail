import { requireWebSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { jsonErrorResponse } from "@/lib/http/errors";
import { listDevices } from "@/lib/services/devices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Lists the account's paired devices. */
export async function GET(): Promise<Response> {
  try {
    const user = await requireWebSession();
    const devices = await listDevices(getDb(), user.id);
    return Response.json({ devices }, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
