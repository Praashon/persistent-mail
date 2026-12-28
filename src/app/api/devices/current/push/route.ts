import { requireDeviceSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { jsonErrorResponse } from "@/lib/http/errors";
import { readJson } from "@/lib/http/read-json";
import { devicePushSchema, updateDevicePush } from "@/lib/services/devices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Sets or clears the push address of the calling device. */
export async function PUT(req: Request): Promise<Response> {
  try {
    const user = await requireDeviceSession();
    const settings = await readJson(req, devicePushSchema, "The push settings are not valid.");
    const result = await updateDevicePush(getDb(), user.id, user.deviceId, settings);
    return Response.json(result, { status: 200, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
