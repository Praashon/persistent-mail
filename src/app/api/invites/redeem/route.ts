import { requirePendingInviteSession } from "@/lib/auth/session";
import { getDb } from "@/lib/db/client";
import { getEnv, isDevAuthBypassEnabled } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { extractClientIp } from "@/lib/security/client-ip";
import { redeemInviteCode } from "@/lib/services/invites";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const redeemInviteSchema = z.object({
  inviteCode: z.string().trim().min(1).max(256),
  disclosureAccepted: z.boolean(),
});

export async function POST(req: Request): Promise<Response> {
  try {
    const pendingInvite = await requirePendingInviteSession();

    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new AppError(400, "INVALID_JSON", "Request body must be valid JSON.");
    }

    const parsed = redeemInviteSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Please provide an invite code and disclosure acknowledgement.",
      );
    }

    const env = getEnv();
    const clientIp = extractClientIp(req.headers);
    const oauthProvider =
      env.NODE_ENV === "development" &&
      isDevAuthBypassEnabled(env) &&
      pendingInvite.oauthSubject.startsWith("dev:")
        ? "dev"
        : "google";

    const result = await redeemInviteCode(getDb(), env, {
      oauthProvider,
      oauthSubject: pendingInvite.oauthSubject,
      email: pendingInvite.email,
      rawCode: parsed.data.inviteCode,
      disclosureAccepted: parsed.data.disclosureAccepted,
      clientIp,
    });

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
