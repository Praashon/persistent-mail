import { requireOwner } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { jsonErrorResponse } from "@/lib/http/errors";
import { createInviteCode } from "@/lib/services/invites";
import { listInviteCodes } from "@/lib/services/owner";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(): Promise<Response> {
  try {
    await requireOwner();
    const invites = await listInviteCodes(getDb());
    return Response.json(
      { invites },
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

export async function POST(): Promise<Response> {
  try {
    const owner = await requireOwner();
    const result = await createInviteCode(getDb(), getEnv(), owner.id);
    return Response.json(result, {
      status: 201,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
