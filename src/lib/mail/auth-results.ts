const TRUSTED_AUTHSERV_ID = "mx.cloudflare.net";
const MAX_AUTHSERV_ID_LENGTH = 128;

export type AuthResultStatus =
  "pass" | "fail" | "softfail" | "neutral" | "none" | "temperror" | "permerror" | "unknown";

export type AuthSummary = {
  available: boolean;
  reason?: "missing" | "untrusted_authserv_id" | "malformed";
  authservId?: string;
  spf?: AuthResultStatus;
  dkim?: AuthResultStatus;
  dmarc?: AuthResultStatus;
  informationalOnly: true;
};

const VALID_AUTH_STATUSES = new Set<AuthResultStatus>([
  "pass",
  "fail",
  "softfail",
  "neutral",
  "none",
  "temperror",
  "permerror",
]);

function normalizeAuthStatus(raw: string): AuthResultStatus {
  const lowered = raw.trim().toLowerCase();
  if (VALID_AUTH_STATUSES.has(lowered as AuthResultStatus)) {
    return lowered as AuthResultStatus;
  }
  return "unknown";
}

function findHeaderBlockEnd(rawBytes: Uint8Array): number {
  for (let i = 0; i < rawBytes.byteLength; i += 1) {
    if (rawBytes[i] === 0x0a && rawBytes[i + 1] === 0x0a) {
      return i;
    }
    if (
      rawBytes[i] === 0x0d &&
      rawBytes[i + 1] === 0x0a &&
      rawBytes[i + 2] === 0x0d &&
      rawBytes[i + 3] === 0x0a
    ) {
      return i;
    }
  }
  return rawBytes.byteLength;
}

function decodeHeaderBlock(rawBytes: Uint8Array): string {
  const headerEnd = findHeaderBlockEnd(rawBytes);
  const headerSlice = rawBytes.subarray(0, headerEnd);
  return new TextDecoder("latin1").decode(headerSlice);
}

function parseUnfoldedHeaders(headerBlock: string): Array<{ name: string; value: string }> {
  const rawLines = headerBlock.split(/\r?\n/);
  const unfoldedLines: string[] = [];

  for (const line of rawLines) {
    if (line.length === 0) {
      break;
    }
    if ((line[0] === " " || line[0] === "\t") && unfoldedLines.length > 0) {
      const prevIndex = unfoldedLines.length - 1;
      const previous = unfoldedLines[prevIndex] ?? "";
      unfoldedLines[prevIndex] = `${previous} ${line.trim()}`;
    } else {
      unfoldedLines.push(line);
    }
  }

  const headers: Array<{ name: string; value: string }> = [];
  for (const line of unfoldedLines) {
    const colonIndex = line.indexOf(":");
    if (colonIndex <= 0) {
      continue;
    }
    const name = line.slice(0, colonIndex).trim().toLowerCase();
    const value = line.slice(colonIndex + 1).trim();
    headers.push({ name, value });
  }
  return headers;
}

function stripCommentsAndSplitSemicolons(input: string): string[] {
  const parts: string[] = [];
  let current = "";
  let commentDepth = 0;
  let inQuotes = false;
  let escaped = false;

  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i] ?? "";

    if (escaped) {
      if (commentDepth === 0) {
        current += ch;
      }
      escaped = false;
      continue;
    }

    if (ch === "\\" && (inQuotes || commentDepth > 0)) {
      escaped = true;
      if (commentDepth === 0) {
        current += ch;
      }
      continue;
    }

    if (commentDepth > 0) {
      if (ch === "(") {
        commentDepth += 1;
      } else if (ch === ")") {
        commentDepth -= 1;
        if (commentDepth === 0) {
          current += " ";
        }
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = !inQuotes;
      current += ch;
      continue;
    }

    if (!inQuotes && ch === "(") {
      commentDepth = 1;
      continue;
    }

    if (!inQuotes && ch === ";") {
      parts.push(current.trim());
      current = "";
      continue;
    }

    current += ch;
  }

  parts.push(current.trim());
  return parts;
}

function sanitizeAuthservId(raw: string): string {
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
    .slice(0, MAX_AUTHSERV_ID_LENGTH);
}

/**
 * Parses Cloudflare-reported SPF, DKIM, and DMARC results strictly from the
 * raw top-of-message RFC 822 header sequence.
 *
 * Security rule: inspects ONLY the very first `Authentication-Results` header
 * encountered top-to-bottom. If that header is missing or its `authserv-id` is
 * not `mx.cloudflare.net`, returns `available: false` immediately without
 * inspecting any subsequent header.
 */
export function parseCloudflareAuthResults(rawBytes: Uint8Array): AuthSummary {
  const headerBlock = decodeHeaderBlock(rawBytes);
  const headers = parseUnfoldedHeaders(headerBlock);

  const firstAuthHeader = headers.find((header) => header.name === "authentication-results");
  if (!firstAuthHeader) {
    return {
      available: false,
      reason: "missing",
      informationalOnly: true,
    };
  }

  const segments = stripCommentsAndSplitSemicolons(firstAuthHeader.value);
  const leadSegment = segments[0] ?? "";
  const authservToken = leadSegment.split(/\s+/)[0] ?? "";
  const authservId = sanitizeAuthservId(authservToken);

  if (authservId.length === 0) {
    return {
      available: false,
      reason: "malformed",
      informationalOnly: true,
    };
  }

  if (authservId.toLowerCase() !== TRUSTED_AUTHSERV_ID) {
    return {
      available: false,
      reason: "untrusted_authserv_id",
      authservId,
      informationalOnly: true,
    };
  }

  const summary: AuthSummary = {
    available: true,
    authservId: TRUSTED_AUTHSERV_ID,
    informationalOnly: true,
  };

  for (let i = 1; i < segments.length; i += 1) {
    const clause = segments[i] ?? "";
    if (clause.length === 0) {
      continue;
    }

    const match = clause.match(/^(spf|dkim|dmarc)\s*=\s*([a-z0-9_-]+)/i);
    if (!match) {
      continue;
    }

    const method = (match[1] ?? "").toLowerCase();
    const status = normalizeAuthStatus(match[2] ?? "");

    if (method === "spf" && summary.spf === undefined) {
      summary.spf = status;
    } else if (method === "dmarc" && summary.dmarc === undefined) {
      summary.dmarc = status;
    } else if (method === "dkim") {
      if (summary.dkim === undefined || (summary.dkim !== "pass" && status === "pass")) {
        summary.dkim = status;
      }
    }
  }

  return summary;
}
