import { getDb } from "@/lib/db/client";
import { getEnv } from "@/lib/env";
import { AppError, jsonErrorResponse } from "@/lib/http/errors";
import { runHousekeeping, verifyCronSecret } from "@/lib/services/housekeeping";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request): Promise<Response> {
  try {
    const env = getEnv();
    if (!verifyCronSecret(req.headers.get("authorization"), env.CRON_SECRET)) {
      throw new AppError(401, "UNAUTHORIZED", "Invalid cron authorization.");
    }

    const result = await runHousekeeping(getDb());
    // Row counts only. A successful run leaves no other trace.
    console.info(JSON.stringify({ event: "housekeeping_complete", ...result.deleted }));
    return Response.json(result, {
      status: 200,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return jsonErrorResponse(error);
  }
}
