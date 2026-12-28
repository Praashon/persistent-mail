import { requireWebSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { jsonErrorResponse } from "@/lib/http/errors";
import { createPairingCode } from "@/lib/services/devices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Creates a single-use code that pairs one device. */
export async function POST(): Promise<Response> {
  try {
    const user = await requireWebSession();
    const pairing = await createPairingCode(getDb(), user.id);
    return Response.json(pairing, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
