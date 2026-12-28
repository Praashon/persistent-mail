import { AppError, jsonErrorResponse } from "@/lib/http/errors";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function POST(): Promise<Response> {
  return jsonErrorResponse(
    new AppError(404, "ENDPOINT_DISABLED", "Invitations are disabled in personal mode."),
  );
}
