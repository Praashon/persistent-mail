import { requireOwner } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { jsonErrorResponse } from "@/lib/http/errors";
import { listInviteRequests } from "@/lib/services/owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    await requireOwner();
    const requests = await listInviteRequests(getDb());
    return Response.json(
      { requests },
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
