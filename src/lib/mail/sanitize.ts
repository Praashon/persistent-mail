import { DEFAULT_MAX_STORED_BODY_BYTES } from "@persistent-mail/shared";
import sanitizeHtml from "sanitize-html";

const ALLOWED_TAGS = [
  "p",
  "br",
  "div",
  "span",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "blockquote",
  "pre",
  "code",
  "ul",
  "ol",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "hr",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "a",
];

const NON_TEXT_TAGS = [
  "script",
  "style",
  "textarea",
  "option",
  "noscript",
  "iframe",
  "object",
  "embed",
  "svg",
  "math",
  "form",
];

const SANITIZE_OPTIONS: sanitizeHtml.IOptions = {
  allowedTags: ALLOWED_TAGS,
  allowedAttributes: {
    a: ["href", "title", "rel", "target"],
    th: ["colspan", "rowspan"],
    td: ["colspan", "rowspan"],
  },
  allowedSchemes: ["https", "mailto"],
  allowedSchemesByTag: {
    a: ["https", "mailto"],
  },
  allowedSchemesAppliedToAttributes: ["href"],
  allowProtocolRelative: false,
  disallowedTagsMode: "discard",
  nonTextTags: NON_TEXT_TAGS,
  parseStyleAttributes: false,
  enforceHtmlBoundary: false,
  transformTags: {
    a: (_tagName, attribs) => {
      const nextAttribs: Record<string, string> = {
        rel: "noopener noreferrer nofollow",
        target: "_blank",
      };
      if (typeof attribs.href === "string") {
        const cleanedHref = attribs.href.replace(/[\u0000-\u001f\u007f]/g, "").trim();
        if (cleanedHref.length > 0) {
          nextAttribs.href = cleanedHref;
        }
      }
      if (typeof attribs.title === "string" && attribs.title.trim().length > 0) {
        nextAttribs.title = attribs.title;
      }
      return {
        tagName: "a",
        attribs: nextAttribs,
      };
    },
  },
};

export type SanitizedBodyResult = {
  textBody: string;
  sanitizedHtml: string;
  bodyTruncated: boolean;
};

export function sanitizeEmailHtml(rawHtml: string): string {
  if (!rawHtml) {
    return "";
  }
  return sanitizeHtml(rawHtml.replace(/\u0000/g, ""), SANITIZE_OPTIONS).replace(/\u0000/g, "");
}

export function truncateUtf8(
  input: string,
  maxBytes: number,
): { value: string; truncated: boolean } {
  if (maxBytes <= 0) {
    return { value: "", truncated: input.length > 0 };
  }

  const buffer = Buffer.from(input, "utf8");
  if (buffer.byteLength <= maxBytes) {
    return { value: input, truncated: false };
  }

  let end = maxBytes;
  // Walk back while pointing inside a UTF-8 multi-byte sequence (continuation byte 10xxxxxx).
  while (end > 0 && ((buffer[end] ?? 0) & 0xc0) === 0x80) {
    end -= 1;
  }

  return {
    value: buffer.subarray(0, end).toString("utf8"),
    truncated: true,
  };
}

function fitSanitizedHtml(sanitizedHtml: string, maxBytes: number): string {
  if (maxBytes <= 0 || sanitizedHtml.length === 0) {
    return "";
  }
  if (Buffer.byteLength(sanitizedHtml, "utf8") <= maxBytes) {
    return sanitizedHtml;
  }

  let sliceBudget = maxBytes;
  for (let attempt = 0; attempt < 8 && sliceBudget > 0; attempt += 1) {
    const truncated = truncateUtf8(sanitizedHtml, sliceBudget).value;
    const resanitized = sanitizeEmailHtml(truncated);
    const resanitizedBytes = Buffer.byteLength(resanitized, "utf8");
    if (resanitizedBytes <= maxBytes) {
      return resanitized;
    }
    const excess = resanitizedBytes - maxBytes;
    sliceBudget = Math.max(0, sliceBudget - excess - 16);
  }

  return "";
}

/**
 * Sanitizes email HTML with a strict allowlist and enforces the combined
 * UTF-8 byte cap across `textBody + sanitizedHtml`. Truncates cleanly on
 * UTF-8 boundaries and re-sanitizes truncated HTML.
 */
export function sanitizeAndBoundBodies(input: {
  textBody: string;
  rawHtml: string;
  maxStoredBodyBytes?: number;
}): SanitizedBodyResult {
  const maxStoredBodyBytes = input.maxStoredBodyBytes ?? DEFAULT_MAX_STORED_BODY_BYTES;
  const fullText = (input.textBody ?? "").replace(/\u0000/g, "");
  const fullHtml = sanitizeEmailHtml(input.rawHtml ?? "");

  const textBytes = Buffer.byteLength(fullText, "utf8");
  const htmlBytes = Buffer.byteLength(fullHtml, "utf8");

  if (textBytes + htmlBytes <= maxStoredBodyBytes) {
    return {
      textBody: fullText,
      sanitizedHtml: fullHtml,
      bodyTruncated: false,
    };
  }

  if (htmlBytes === 0) {
    return {
      textBody: truncateUtf8(fullText, maxStoredBodyBytes).value,
      sanitizedHtml: "",
      bodyTruncated: true,
    };
  }

  if (textBytes === 0) {
    return {
      textBody: "",
      sanitizedHtml: fitSanitizedHtml(fullHtml, maxStoredBodyBytes),
      bodyTruncated: true,
    };
  }

  const halfBudget = Math.floor(maxStoredBodyBytes / 2);
  let textBudget = Math.min(textBytes, halfBudget);
  const leftoverForText = maxStoredBodyBytes - Math.min(htmlBytes, maxStoredBodyBytes - textBudget);
  if (leftoverForText > textBudget) {
    textBudget = Math.min(textBytes, leftoverForText);
  }

  const textBody = truncateUtf8(fullText, textBudget).value;
  const finalTextBytes = Buffer.byteLength(textBody, "utf8");
  const htmlBudget = Math.max(0, maxStoredBodyBytes - finalTextBytes);
  const sanitizedHtml = fitSanitizedHtml(fullHtml, htmlBudget);

  return {
    textBody,
    sanitizedHtml,
    bodyTruncated: true,
  };
}
