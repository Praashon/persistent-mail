import PostalMime, { type Address, type Attachment } from "postal-mime";
import { parseCloudflareAuthResults, type AuthSummary } from "./auth-results";

const ALLOWED_HEADER_NAMES = new Set(["from", "to", "subject", "date", "message-id", "reply-to"]);
const MAX_HEADER_VALUE_LENGTH = 512;
const MAX_DATE_HEADER_LENGTH = 128;
const MAX_SENDER_LENGTH = 512;
const MAX_SUBJECT_LENGTH = 512;
const MAX_FILENAME_LENGTH = 255;
const MAX_MIME_TYPE_LENGTH = 128;
const MAX_ATTACHMENTS_METADATA = 50;
const CONTROL_CHARS_REGEX = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g;
const LINE_BREAKS_REGEX = /[\r\n]+/g;

export type SafeHeader = {
  name: string;
  value: string;
};

export type AttachmentMetadata = {
  filename: string | null;
  mimeType: string;
  sizeBytes: number;
};

export type ParsedInboundMime = {
  sender: string;
  subject: string;
  headers: SafeHeader[];
  authSummary: AuthSummary;
  textBody: string;
  rawHtml: string;
  attachments: AttachmentMetadata[];
};

function cleanHeaderValue(raw: string, maxLength: number): string {
  return raw
    .replace(CONTROL_CHARS_REGEX, "")
    .replace(LINE_BREAKS_REGEX, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, maxLength);
}

function formatAddress(addr: Address | undefined): string {
  if (!addr) {
    return "";
  }
  if ("group" in addr && Array.isArray(addr.group)) {
    const members = addr.group
      .map((member) => formatAddress(member))
      .filter((item) => item.length > 0)
      .join(", ");
    const groupName = cleanHeaderValue(addr.name ?? "", MAX_SENDER_LENGTH);
    if (groupName && members) {
      return `${groupName}: ${members}`;
    }
    return members || groupName;
  }

  const mailboxName = cleanHeaderValue(addr.name ?? "", MAX_SENDER_LENGTH);
  const mailboxAddress = cleanHeaderValue(addr.address ?? "", MAX_SENDER_LENGTH);
  if (mailboxName && mailboxAddress) {
    return `${mailboxName} <${mailboxAddress}>`;
  }
  return mailboxAddress || mailboxName;
}

function formatAddressList(addrs: Address[] | undefined): string {
  if (!Array.isArray(addrs) || addrs.length === 0) {
    return "";
  }
  return addrs
    .map((addr) => formatAddress(addr))
    .filter((item) => item.length > 0)
    .join(", ");
}

function sanitizeFilename(filename: string | null): string | null {
  if (!filename) {
    return null;
  }
  const cleaned = cleanHeaderValue(filename, MAX_FILENAME_LENGTH);
  return cleaned.length > 0 ? cleaned : null;
}

function sanitizeMimeType(mimeType: string | undefined): string {
  if (!mimeType) {
    return "application/octet-stream";
  }
  const cleaned = cleanHeaderValue(mimeType, MAX_MIME_TYPE_LENGTH).toLowerCase();
  return cleaned.length > 0 ? cleaned : "application/octet-stream";
}

function computeBase64DecodedByteLength(base64: string): number {
  const compact = base64.replace(/\s+/g, "");
  if (compact.length === 0) {
    return 0;
  }
  let padding = 0;
  if (compact.endsWith("==")) {
    padding = 2;
  } else if (compact.endsWith("=")) {
    padding = 1;
  }
  return Math.max(0, Math.floor((compact.length * 3) / 4) - padding);
}

function extractAttachmentSizeBytes(attachment: Attachment): number {
  const content = attachment.content;
  if (content instanceof ArrayBuffer) {
    return content.byteLength;
  }
  if (ArrayBuffer.isView(content)) {
    return content.byteLength;
  }
  if (typeof content === "string") {
    if (attachment.encoding === "base64") {
      return computeBase64DecodedByteLength(content);
    }
    return Buffer.byteLength(content, "utf8");
  }
  return 0;
}

function extractAttachmentMetadataOnly(attachments: Attachment[]): AttachmentMetadata[] {
  const limited = attachments.slice(0, MAX_ATTACHMENTS_METADATA);
  const metadata: AttachmentMetadata[] = [];

  for (const attachment of limited) {
    metadata.push({
      filename: sanitizeFilename(attachment.filename),
      mimeType: sanitizeMimeType(attachment.mimeType),
      sizeBytes: extractAttachmentSizeBytes(attachment),
    });
  }

  return metadata;
}

export async function parseInboundMime(
  rawBytes: Uint8Array,
  options: { envelopeFrom?: string } = {},
): Promise<ParsedInboundMime> {
  const authSummary = parseCloudflareAuthResults(rawBytes);

  const parsed = await PostalMime.parse(rawBytes, {
    maxNestingDepth: 10,
    maxRfc822NestingDepth: 3,
    attachmentEncoding: "arraybuffer",
  });

  // Immediately retain metadata only and drop references to raw attachment byte payloads.
  const attachments = extractAttachmentMetadataOnly(parsed.attachments ?? []);
  parsed.attachments = [];

  const headers: SafeHeader[] = [];
  if (Array.isArray(parsed.headers)) {
    for (const header of parsed.headers) {
      const name = (header.key ?? "").trim().toLowerCase();
      if (!ALLOWED_HEADER_NAMES.has(name)) {
        continue;
      }
      const maxLen = name === "date" ? MAX_DATE_HEADER_LENGTH : MAX_HEADER_VALUE_LENGTH;
      const value = cleanHeaderValue(header.value ?? "", maxLen);
      if (value.length > 0) {
        headers.push({ name, value });
      }
    }
  }

  const fromHeader = headers.find((header) => header.name === "from")?.value ?? "";
  const formattedFrom = formatAddress(parsed.from);
  const formattedTo = formatAddressList(parsed.to);
  const formattedReplyTo = formatAddressList(parsed.replyTo);

  if (fromHeader.length === 0 && formattedFrom.length > 0) {
    headers.push({ name: "from", value: formattedFrom.slice(0, MAX_HEADER_VALUE_LENGTH) });
  }
  if (!headers.some((header) => header.name === "to") && formattedTo.length > 0) {
    headers.push({ name: "to", value: formattedTo.slice(0, MAX_HEADER_VALUE_LENGTH) });
  }
  if (!headers.some((header) => header.name === "reply-to") && formattedReplyTo.length > 0) {
    headers.push({ name: "reply-to", value: formattedReplyTo.slice(0, MAX_HEADER_VALUE_LENGTH) });
  }

  const sender = cleanHeaderValue(
    formattedFrom || fromHeader || options.envelopeFrom || "",
    MAX_SENDER_LENGTH,
  );
  const subject = cleanHeaderValue(parsed.subject ?? "", MAX_SUBJECT_LENGTH);
  const textBody = typeof parsed.text === "string" ? parsed.text : "";
  const rawHtml = typeof parsed.html === "string" ? parsed.html : "";

  return {
    sender,
    subject,
    headers,
    authSummary,
    textBody,
    rawHtml,
    attachments,
  };
}
