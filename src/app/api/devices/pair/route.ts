import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonErrorResponse } from "@/lib/http/errors";
import { readJson } from "@/lib/http/read-json";
import { extractClientIp } from "@/lib/security/client-ip";
import { pairDevice, pairDeviceSchema } from "@/lib/services/devices";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Open to anyone: the single-use code is what proves the caller may pair. */
export async function POST(req: Request): Promise<Response> {
  try {
    const input = await readJson(
      req,
      pairDeviceSchema,
      "Enter the 16-character pairing code and a device name of up to 64 characters.",
    );
    const device = await pairDevice(getDb(), getEnv(), {
      ...input,
      clientIp: extractClientIp(req.headers),
    });
    return Response.json(device, { status: 201, headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
