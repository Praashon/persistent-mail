import { requireOwner } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { jsonErrorResponse } from "@/lib/http/errors";
import { listUsers } from "@/lib/services/owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    await requireOwner();
    const users = await listUsers(getDb());
    return Response.json(
      { users },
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
