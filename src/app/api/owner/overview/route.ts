import { requireOwner } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonErrorResponse } from "@/lib/http/errors";
import { getOwnerOverview } from "@/lib/services/owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    await requireOwner();
    const overview = await getOwnerOverview(getDb(), getEnv());
    return Response.json(overview, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
