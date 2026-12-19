const TURNSTILE_VERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export interface VerifyTurnstileInput {
  token: string;
  remoteIp?: string;
  secretKey: string;
  fetchImpl?: typeof fetch;
}

export interface VerifyTurnstileResult {
  success: boolean;
  errorCodes: string[];
  hostname?: string;
}

interface TurnstileApiResponse {
  success?: unknown;
  "error-codes"?: unknown;
  hostname?: unknown;
}

export async function verifyTurnstileToken(
  input: VerifyTurnstileInput,
): Promise<VerifyTurnstileResult> {
  const token = input.token.trim();
  const secretKey = input.secretKey.trim();

  if (token.length === 0 || secretKey.length === 0) {
    return {
      success: false,
      errorCodes: ["missing-input-response"],
    };
  }

  const body = new URLSearchParams({
    secret: secretKey,
    response: token,
  });

  if (input.remoteIp && input.remoteIp.trim().length > 0 && input.remoteIp !== "unknown") {
    body.set("remoteip", input.remoteIp.trim());
  }

  const fetchImpl = input.fetchImpl ?? fetch;

  try {
    const response = await fetchImpl(TURNSTILE_VERIFY_URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
      },
      body,
    });

    if (!response.ok) {
      return {
        success: false,
        errorCodes: ["verification_http_error"],
      };
    }

    const payload = (await response.json()) as TurnstileApiResponse;
    const errorCodes = Array.isArray(payload["error-codes"])
      ? payload["error-codes"].filter((entry): entry is string => typeof entry === "string")
      : [];

    if (payload.success === true) {
      return {
        success: true,
        errorCodes,
        hostname: typeof payload.hostname === "string" ? payload.hostname : undefined,
      };
    }

    return {
      success: false,
      errorCodes: errorCodes.length > 0 ? errorCodes : ["verification_failed"],
    };
  } catch {
    return {
      success: false,
      errorCodes: ["verification_unavailable"],
    };
  }
}
