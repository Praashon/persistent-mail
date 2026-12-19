import { createHmac } from "node:crypto";

export function extractClientIp(headers: Headers): string {
  const candidates = [
    headers.get("x-vercel-forwarded-for"),
    headers.get("cf-connecting-ip"),
    headers.get("x-forwarded-for"),
    headers.get("x-real-ip"),
  ];

  for (const candidate of candidates) {
    if (!candidate) {
      continue;
    }
    const first = candidate.split(",")[0]?.trim();
    if (first && first.length > 0 && first.length <= 128) {
      return first;
    }
  }

  return "unknown";
}

export function hashClientIdentifier(scope: string, rawValue: string, secret: string): string {
  if (secret.length === 0) {
    throw new RangeError("HMAC secret for client identifier hashing must not be empty.");
  }
  return createHmac("sha256", secret).update(`${scope}:${rawValue}`).digest("hex");
}
