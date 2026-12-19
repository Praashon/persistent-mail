const MAX_OTP_CANDIDATES = 5;
const MAX_LINK_CANDIDATES = 5;
const MAX_URL_LENGTH = 2048;

export type OtpCandidate = {
  value: string;
  confidence: "high" | "medium";
  contextLabel: string;
  heuristic: true;
};

export type LinkCandidate = {
  url: string;
  label: string;
  score: number;
  heuristic: true;
};

export type ExtractedCandidates = {
  otps: OtpCandidate[];
  links: LinkCandidate[];
};

const YEAR_FALSE_POSITIVE_REGEX = /^20(?:2[4-9]|3[0-5])$/;
const MONTH_NAMES =
  "(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?)";
const MONTH_BEFORE_REGEX = new RegExp(`\\b${MONTH_NAMES}\\s+(?:\\d{1,2},?\\s*)?$`, "i");
const MONTH_AFTER_REGEX = new RegExp(`^,?\\s*${MONTH_NAMES}\\b`, "i");

const ORDER_ID_PREFIX_REGEX =
  /\b(?:order|invoice|inv|tracking|track|ticket|receipt|reference|ref|case|shipment|shipping|account|acct|customer|member|po|transaction|txn|payment|booking|reservation|serial|model|sku|part|parcel|waybill)\s*(?:#|no\.?|number|num|id)?\s*[:#\-]?\s*$/i;
const CONFIRMATION_NUM_PREFIX_REGEX = /\bconfirmation\s*(?:#|no\.?|number|num)\s*[:#\-]?\s*$/i;
const PHONE_PREFIX_REGEX =
  /(?:\b(?:tel|telephone|phone|call|fax|mob|mobile|whatsapp|sms\s+number|dial)\s*[:#\-]?\s*|\+\d{0,3}[\s\-().]*)$/i;
const POSTAL_LABEL_PREFIX_REGEX =
  /\b(?:zip|postal|postcode|post\s+code|zip\s+code)\s*(?:code)?\s*[:#\-]?\s*$/i;
const US_STATE_ZIP_PREFIX_REGEX =
  /(?:,\s*[A-Z]{2}\s+|\b(?:AL|AK|AZ|AR|CA|CO|CT|DE|FL|GA|HI|ID|IL|IN|IA|KS|KY|LA|ME|MD|MA|MI|MN|MS|MO|MT|NE|NV|NH|NJ|NM|NY|NC|ND|OH|OK|OR|PA|RI|SC|SD|TN|TX|UT|VT|VA|WA|WV|WI|WY|DC)\s+)$/;
const CURRENCY_PREFIX_REGEX = /(?:[$€£¥₹]|(?:USD|EUR|GBP|CAD|AUD|JPY|INR|NPR|Rs\.?)\s*)$/i;
const CURRENCY_SUFFIX_REGEX = /^\s*(?:USD|EUR|GBP|CAD|AUD|JPY|INR|NPR)\b/i;
const COPYRIGHT_PREFIX_REGEX = /(?:©|\(c\)|copyright)\s*$/i;

const EXPLICIT_OTP_KEYWORD_REGEX =
  /\b(?:verification\s+code|security\s+code|one[- ]time\s+(?:code|password|passcode|pin)|otp(?:\s+code)?|2fa\s+code|mfa\s+code|passcode|login\s+code|sign[- ]?in\s+code|authentication\s+code|auth\s+code|reset\s+code|confirmation\s+code|access\s+code|verify\s+(?:with|using)\s+(?:code)?|your\s+code|enter\s+(?:the\s+)?code|use\s+(?:the\s+)?code|code\s+is)\b/i;

const GENERAL_VERIFICATION_REGEX =
  /\b(?:verify|verification|one[- ]time|otp|2fa|mfa|passcode|security\s+code|login\s+code|sign[- ]?in\s+code|confirmation\s+code|authenticate)\b/i;

const LABELED_OTP_PATTERN =
  /\b(verification\s+code|security\s+code|one[- ]time\s+(?:code|password|passcode|pin)|otp(?:\s+code)?|2fa\s+code|mfa\s+code|passcode|login\s+code|sign[- ]?in\s+code|authentication\s+code|auth\s+code|reset\s+code|confirmation\s+code|access\s+code|your\s+code|code)\s*(?:is|was|:|-|–|—|\s){1,4}\s*([A-Z0-9]{2,6}(?:-[A-Z0-9]{2,6})?|\d{3}[ -]\d{3}|\d{4,8})\b/gi;

const STANDALONE_DIGIT_PATTERN =
  /(?<![#A-Za-z0-9/.\-+])(\d{3}[ -]\d{3}|\d{4,8})(?![A-Za-z0-9/.\-])/g;

const LINK_POSITIVE_KEYWORDS: Array<[RegExp, number]> = [
  [/\bverify\b/i, 4],
  [/\bconfirm\b/i, 4],
  [/\bactivate\b/i, 4],
  [/\bmagic\b/i, 4],
  [/\bvalidate\b/i, 3],
  [/\bsign[-_]?in\b|\blog[-_]?in\b/i, 3],
  [/\breset\b/i, 3],
  [/\boauth\b|\bsso\b|\bauth\b/i, 3],
  [/[?&](?:token|code|otp|key|verify|sig)=/i, 3],
  [/\binvite\b/i, 2],
  [/\bpassword\b/i, 2],
  [/\bsecurity\b/i, 1],
  [/\baccount\b/i, 1],
];

const LINK_NEGATIVE_KEYWORDS: Array<[RegExp, number]> = [
  [/\bunsubscribe\b/i, -10],
  [/\bmanage[-_]?subscription/i, -6],
  [/\bprivacy\b/i, -5],
  [/\bterms\b/i, -5],
  [/\bpreferences\b/i, -4],
];

const SOCIAL_HOSTS = new Set([
  "facebook.com",
  "www.facebook.com",
  "twitter.com",
  "www.twitter.com",
  "x.com",
  "www.x.com",
  "linkedin.com",
  "www.linkedin.com",
  "instagram.com",
  "www.instagram.com",
]);

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&nbsp;/gi, " ")
    .replace(/&amp;/gi, "&")
    .replace(/&lt;/gi, "<")
    .replace(/&gt;/gi, ">")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&#x([0-9a-f]+);/gi, (_, hex: string) => {
      const code = Number.parseInt(hex, 16);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      const code = Number.parseInt(dec, 10);
      return Number.isFinite(code) && code >= 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : " ";
    });
}

function stripHtmlToText(rawHtml: string): string {
  if (!rawHtml) {
    return "";
  }
  const withoutNonContent = rawHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, " ")
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, " ")
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, " ")
    .replace(/<svg\b[^>]*>[\s\S]*?<\/svg>/gi, " ")
    .replace(/<math\b[^>]*>[\s\S]*?<\/math>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");

  const withBreaks = withoutNonContent.replace(
    /<\/?(?:p|div|br|tr|td|th|li|h[1-6]|section|article|header|footer|blockquote|pre)\b[^>]*>/gi,
    "\n",
  );
  const stripped = withBreaks.replace(/<[^>]+>/g, " ");
  return decodeHtmlEntities(stripped)
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n");
}

function normalizeCandidateValue(raw: string): string {
  const trimmed = raw.trim();
  if (/^\d{3}[ -]\d{3}$/.test(trimmed)) {
    return trimmed.replace(/[ -]/g, "");
  }
  return trimmed;
}

function isLikelyFalsePositiveOtp(
  text: string,
  matchStart: number,
  matchEnd: number,
  rawToken: string,
  normalizedValue: string,
): boolean {
  const before = text.slice(Math.max(0, matchStart - 48), matchStart);
  const after = text.slice(matchEnd, Math.min(text.length, matchEnd + 32));
  const charBefore = matchStart > 0 ? (text[matchStart - 1] ?? "") : "";
  const charAfter = matchEnd < text.length ? (text[matchEnd] ?? "") : "";

  // CSS hex color (#a1b2c3 or #482913)
  if (charBefore === "#") {
    return true;
  }
  if (/(?:color|background|border|fill|stroke)\s*:\s*#?$/i.test(before)) {
    return true;
  }

  // Decimal numbers / currency ($1234.56, USD 4500, 1,234)
  if (CURRENCY_PREFIX_REGEX.test(before) || CURRENCY_SUFFIX_REGEX.test(after)) {
    return true;
  }
  if (charAfter === "." && /^\.\d{2}\b/.test(after)) {
    return true;
  }
  if (charBefore === "," && /\d,$/.test(before)) {
    return true;
  }

  // Years 2024-2035 and copyright years
  if (YEAR_FALSE_POSITIVE_REGEX.test(normalizedValue)) {
    return true;
  }
  if (COPYRIGHT_PREFIX_REGEX.test(before) && /^(?:19|20)\d{2}$/.test(normalizedValue)) {
    return true;
  }

  // Date formats (YYYY-MM-DD, MM/DD/YYYY, DD.MM.YYYY, etc.)
  if (
    (charAfter === "-" || charAfter === "/") &&
    /^(?:-\d{1,2}-\d{1,2}|\/\d{1,2}\/\d{1,4})/.test(after)
  ) {
    return true;
  }
  if (
    (charBefore === "-" || charBefore === "/") &&
    /(?:\d{2,4}-\d{1,2}-|\d{1,2}\/\d{1,2}\/)$/.test(before)
  ) {
    return true;
  }
  if (MONTH_BEFORE_REGEX.test(before) || MONTH_AFTER_REGEX.test(after)) {
    return true;
  }

  // Phone numbers
  if (PHONE_PREFIX_REGEX.test(before)) {
    return true;
  }
  if (charBefore === "(" && charAfter === ")") {
    return true;
  }
  if (/^\s*[-)]\s*\d{3,4}(?:[- ]\d{4})?\b/.test(after)) {
    return true;
  }
  if (/(?:\+\d{1,3}[- ]|\(\d{3}\)[- ]|\b\d{3}-)\s*$/.test(before)) {
    return true;
  }

  // Postal / ZIP codes
  if (POSTAL_LABEL_PREFIX_REGEX.test(before) || US_STATE_ZIP_PREFIX_REGEX.test(before)) {
    return true;
  }
  if (/^\d{5}$/.test(rawToken) && /^-\d{4}\b/.test(after)) {
    return true;
  }

  // Order / invoice / tracking / ticket / account / reference IDs
  if (ORDER_ID_PREFIX_REGEX.test(before) || CONFIRMATION_NUM_PREFIX_REGEX.test(before)) {
    return true;
  }

  // Tracking-style long alphanumeric prefixes directly attached
  if (/^1Z[0-9A-Z]{6,}$/i.test(rawToken)) {
    return true;
  }

  return false;
}

function isValidOtpShape(
  rawToken: string,
  normalizedValue: string,
  hasExplicitLabel: boolean,
): boolean {
  if (/^\d{4,8}$/.test(normalizedValue)) {
    return true;
  }
  if (!hasExplicitLabel) {
    return false;
  }
  // Alphanumeric code must contain at least one digit and one letter, 5..12 chars total.
  const compact = rawToken.replace(/-/g, "");
  if (compact.length < 5 || compact.length > 10) {
    return false;
  }
  const hasDigit = /\d/.test(compact);
  const hasLetter = /[A-Z]/i.test(compact);
  return hasDigit && hasLetter;
}

function extractOtpCandidatesFromText(text: string): OtpCandidate[] {
  if (!text) {
    return [];
  }

  const results: OtpCandidate[] = [];
  const seen = new Set<string>();

  // Pass 1: Explicitly labeled OTPs (numeric 4-8 digits or alphanumeric with digit+letter).
  LABELED_OTP_PATTERN.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LABELED_OTP_PATTERN.exec(text)) !== null) {
    const label = (match[1] ?? "code").replace(/\s+/g, " ").trim();
    const rawToken = match[2] ?? "";
    const tokenOffset = match[0].lastIndexOf(rawToken);
    const matchStart = match.index + Math.max(0, tokenOffset);
    const matchEnd = matchStart + rawToken.length;
    const normalizedValue = normalizeCandidateValue(rawToken);

    if (!isValidOtpShape(rawToken, normalizedValue, true)) {
      continue;
    }
    if (isLikelyFalsePositiveOtp(text, matchStart, matchEnd, rawToken, normalizedValue)) {
      continue;
    }
    if (seen.has(normalizedValue)) {
      continue;
    }

    // If the label is simply generic "code", verify it wasn't "postal code" / "zip code" / "country code" / "promo code".
    if (label.toLowerCase() === "code") {
      const prefixContext = text.slice(Math.max(0, match.index - 24), match.index);
      if (
        /\b(?:postal|zip|area|country|promo|coupon|discount|error|status|hex|color|product|airport|swift|bic|iban|qr|bar|invite)\s+$/i.test(
          prefixContext,
        )
      ) {
        continue;
      }
      if (
        !EXPLICIT_OTP_KEYWORD_REGEX.test(text.slice(Math.max(0, match.index - 120), matchEnd + 80))
      ) {
        continue;
      }
    }

    seen.add(normalizedValue);
    results.push({
      value: normalizedValue,
      confidence: label.toLowerCase() === "code" ? "medium" : "high",
      contextLabel: label.slice(0, 64),
      heuristic: true,
    });
  }

  // Pass 2: Standalone 4-8 digit numbers near verification keywords (or on their own line when email mentions verification).
  const hasEmailVerificationCue = GENERAL_VERIFICATION_REGEX.test(text);
  if (hasEmailVerificationCue) {
    STANDALONE_DIGIT_PATTERN.lastIndex = 0;
    while ((match = STANDALONE_DIGIT_PATTERN.exec(text)) !== null) {
      const rawToken = match[1] ?? "";
      const matchStart = match.index;
      const matchEnd = matchStart + rawToken.length;
      const normalizedValue = normalizeCandidateValue(rawToken);

      if (!isValidOtpShape(rawToken, normalizedValue, false)) {
        continue;
      }
      if (seen.has(normalizedValue)) {
        continue;
      }
      if (isLikelyFalsePositiveOtp(text, matchStart, matchEnd, rawToken, normalizedValue)) {
        continue;
      }

      const nearby = text.slice(
        Math.max(0, matchStart - 100),
        Math.min(text.length, matchEnd + 100),
      );
      const lineStart = text.lastIndexOf("\n", matchStart - 1) + 1;
      const lineEndRaw = text.indexOf("\n", matchEnd);
      const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
      const lineText = text.slice(lineStart, lineEnd).trim();
      const isIsolatedLine = lineText === rawToken.trim();

      if (
        GENERAL_VERIFICATION_REGEX.test(nearby) ||
        (isIsolatedLine && normalizedValue.length === 6)
      ) {
        seen.add(normalizedValue);
        results.push({
          value: normalizedValue,
          confidence: isIsolatedLine && normalizedValue.length === 6 ? "high" : "medium",
          contextLabel: isIsolatedLine ? "standalone code" : "nearby verification text",
          heuristic: true,
        });
      }
    }
  }

  // High confidence first, preserve discovery order within tier, cap at 5.
  return results
    .sort((a, b) => (a.confidence === b.confidence ? 0 : a.confidence === "high" ? -1 : 1))
    .slice(0, MAX_OTP_CANDIDATES);
}

function validateAndNormalizeHttpsUrl(rawUrl: string): URL | null {
  const decoded = decodeHtmlEntities(rawUrl).trim();
  if (
    decoded.length === 0 ||
    decoded.length > MAX_URL_LENGTH ||
    /[\u0000-\u001f\u007f]/.test(decoded)
  ) {
    return null;
  }

  if (!decoded.toLowerCase().startsWith("https://")) {
    return null;
  }

  try {
    const parsed = new URL(decoded);
    if (parsed.protocol !== "https:") {
      return null;
    }
    if (parsed.username || parsed.password) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

function scoreVerificationLink(url: URL, label: string): number {
  const haystackUrl = `${url.hostname}${url.pathname}${url.search}`.toLowerCase();
  const haystackLabel = label.toLowerCase();
  let score = 0;

  for (const [pattern, weight] of LINK_POSITIVE_KEYWORDS) {
    if (pattern.test(haystackUrl) || pattern.test(haystackLabel)) {
      score += weight;
    }
  }

  for (const [pattern, penalty] of LINK_NEGATIVE_KEYWORDS) {
    if (pattern.test(haystackUrl) || pattern.test(haystackLabel)) {
      score += penalty;
    }
  }

  if (SOCIAL_HOSTS.has(url.hostname.toLowerCase()) && url.pathname.length <= 2) {
    score -= 4;
  }

  return score;
}

function extractLinkCandidates(textBody: string, rawHtml: string): LinkCandidate[] {
  const found = new Map<string, LinkCandidate>();

  const consider = (rawUrl: string, rawLabel: string): void => {
    const parsed = validateAndNormalizeHttpsUrl(rawUrl);
    if (!parsed) {
      return;
    }

    const label = decodeHtmlEntities(rawLabel.replace(/<[^>]+>/g, " "))
      .replace(/\s+/g, " ")
      .trim()
      .slice(0, 120);
    const score = scoreVerificationLink(parsed, label);
    if (score < 3) {
      return;
    }

    const normalizedUrl = parsed.toString();
    const existing = found.get(normalizedUrl);
    if (!existing || score > existing.score) {
      found.set(normalizedUrl, {
        url: normalizedUrl,
        label: label || parsed.hostname,
        score,
        heuristic: true,
      });
    }
  };

  if (rawHtml) {
    const anchorRegex =
      /<a\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))[^>]*>([\s\S]*?)<\/a>/gi;
    let match: RegExpExecArray | null;
    while ((match = anchorRegex.exec(rawHtml)) !== null) {
      const href = match[1] ?? match[2] ?? match[3] ?? "";
      const inner = match[4] ?? "";
      consider(href, inner);
    }
  }

  const plainUrlRegex = /https:\/\/[^\s<>"')\]}]+/gi;
  const sources = [textBody, stripHtmlToText(rawHtml)];
  for (const source of sources) {
    plainUrlRegex.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = plainUrlRegex.exec(source)) !== null) {
      const rawUrl = (match[0] ?? "").replace(/[.,;:!?]+$/, "");
      consider(rawUrl, "");
    }
  }

  return Array.from(found.values())
    .sort((a, b) => b.score - a.score)
    .slice(0, MAX_LINK_CANDIDATES);
}

/**
 * Extracts heuristic OTP codes and HTTPS-only verification links from parsed
 * plain text and raw HTML. MUST be called BEFORE storage truncation.
 */
export function extractCandidates(input: {
  textBody: string;
  rawHtml: string;
}): ExtractedCandidates {
  const htmlText = stripHtmlToText(input.rawHtml);
  const combinedText = [input.textBody, htmlText].filter((part) => part.length > 0).join("\n\n");

  const otps = extractOtpCandidatesFromText(combinedText);
  const links = extractLinkCandidates(input.textBody, input.rawHtml);

  return { otps, links };
}
