import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { extractClientIp } from "@/lib/security/client-ip";
import { submitInviteRequest } from "@/lib/services/invites";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const createInviteRequestSchema = z.object({
  contactMethod: z.enum(["email", "phone"]),
  contactValue: z.string().trim().min(1).max(254),
  note: z.string().max(500).optional().nullable(),
  turnstileToken: z.string().trim().min(1).max(4096),
});

export async function POST(req: Request): Promise<Response> {
  try {
    let body: unknown;
    try {
      body = await req.json();
    } catch {
      throw new AppError(400, "INVALID_JSON", "Request body must be valid JSON.");
    }

    const parsed = createInviteRequestSchema.safeParse(body);
    if (!parsed.success) {
      throw new AppError(
        400,
        "VALIDATION_ERROR",
        "Please provide a valid contact method, contact value, and verification token.",
      );
    }

    const env = getEnv();
    const clientIp = extractClientIp(req.headers);

    const request = await submitInviteRequest(getDb(), env, {
      contactMethod: parsed.data.contactMethod,
      contactValue: parsed.data.contactValue,
      note: parsed.data.note ?? null,
      turnstileToken: parsed.data.turnstileToken,
      clientIp,
    });

    return Response.json(
      { request },
      {
        status: 201,
        headers: {
          "Cache-Control": "no-store",
        },
      },
    );
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
