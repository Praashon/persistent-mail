import type { z } from "zod";
import { AppError } from "@/lib/http/errors";

/** Parses and validates a JSON request body. `message` is shown when it does not match. */
export async function readJson<T extends z.ZodTypeAny>(
  req: Request,
  schema: T,
  message: string,
): Promise<z.output<T>> {
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    throw new AppError(400, "INVALID_JSON", "Request body must be valid JSON.");
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new AppError(400, "VALIDATION_ERROR", message);
  }
  return parsed.data;
}
