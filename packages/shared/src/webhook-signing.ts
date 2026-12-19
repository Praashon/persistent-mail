import { WEBHOOK_HEADERS } from "./constants";

const HEX_REGEX = /^[0-9a-f]+$/i;
const SHA256_HEX_LENGTH = 64;
const textEncoder = new TextEncoder();

export interface WebhookCanonicalInput {
  timestamp: string;
  nonce: string;
  envelopeFrom: string;
  envelopeTo: string;
  bodySha256: string;
}

export interface SignWebhookRequestInput {
  secret: string;
  timestamp: string;
  nonce: string;
  envelopeFrom: string;
  envelopeTo: string;
  bodyBytes: Uint8Array;
}

export interface SignedWebhookRequest {
  bodySha256: string;
  signature: string;
  canonicalString: string;
  headers: Record<string, string>;
}

export interface VerifyWebhookSignatureInput extends WebhookCanonicalInput {
  secret: string;
  signature: string;
}

function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return copy.buffer;
}

export function bytesToHex(bytes: Uint8Array): string {
  let hex = "";
  for (let i = 0; i < bytes.byteLength; i += 1) {
    const byte = bytes[i];
    if (byte === undefined) {
      throw new RangeError("Unexpected missing byte during hex encoding.");
    }
    hex += byte.toString(16).padStart(2, "0");
  }
  return hex;
}

export function hexToBytes(hex: string): Uint8Array {
  if (hex.length === 0 || hex.length % 2 !== 0 || !HEX_REGEX.test(hex)) {
    throw new RangeError("Input is not a valid non-empty even-length hexadecimal string.");
  }
  const bytes = new Uint8Array(hex.length / 2);
  for (let i = 0; i < bytes.byteLength; i += 1) {
    bytes[i] = Number.parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return bytes;
}

export function constantTimeEqualHex(a: string, b: string): boolean {
  if (
    a.length === 0 ||
    b.length === 0 ||
    a.length !== b.length ||
    a.length % 2 !== 0 ||
    !HEX_REGEX.test(a) ||
    !HEX_REGEX.test(b)
  ) {
    return false;
  }

  const aBytes = hexToBytes(a);
  const bBytes = hexToBytes(b);
  let diff = 0;
  for (let i = 0; i < aBytes.byteLength; i += 1) {
    diff |= (aBytes[i] ?? 0) ^ (bBytes[i] ?? 0);
  }
  return diff === 0;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await globalThis.crypto.subtle.digest("SHA-256", toArrayBuffer(bytes));
  return bytesToHex(new Uint8Array(digest));
}

export function buildWebhookCanonicalString(input: WebhookCanonicalInput): string {
  return `v1\n${input.timestamp}\n${input.nonce}\n${input.envelopeFrom}\n${input.envelopeTo}\n${input.bodySha256}`;
}

export async function computeHmacSha256Hex(secret: string, message: string): Promise<string> {
  if (secret.length === 0) {
    throw new RangeError("HMAC secret must not be empty.");
  }

  const keyBytes = textEncoder.encode(secret);
  const key = await globalThis.crypto.subtle.importKey(
    "raw",
    toArrayBuffer(keyBytes),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const messageBytes = textEncoder.encode(message);
  const signatureBuffer = await globalThis.crypto.subtle.sign(
    "HMAC",
    key,
    toArrayBuffer(messageBytes),
  );
  return bytesToHex(new Uint8Array(signatureBuffer));
}

export async function signWebhookRequest(
  input: SignWebhookRequestInput,
): Promise<SignedWebhookRequest> {
  const envelopeFrom = input.envelopeFrom.trim().toLowerCase();
  const envelopeTo = input.envelopeTo.trim().toLowerCase();
  const bodySha256 = await sha256Hex(input.bodyBytes);
  const canonicalString = buildWebhookCanonicalString({
    timestamp: input.timestamp,
    nonce: input.nonce,
    envelopeFrom,
    envelopeTo,
    bodySha256,
  });
  const signature = await computeHmacSha256Hex(input.secret, canonicalString);

  return {
    bodySha256,
    signature,
    canonicalString,
    headers: {
      [WEBHOOK_HEADERS.timestamp]: input.timestamp,
      [WEBHOOK_HEADERS.nonce]: input.nonce,
      [WEBHOOK_HEADERS.envelopeFrom]: envelopeFrom,
      [WEBHOOK_HEADERS.envelopeTo]: envelopeTo,
      [WEBHOOK_HEADERS.bodySha256]: bodySha256,
      [WEBHOOK_HEADERS.signature]: signature,
    },
  };
}

export async function verifyWebhookSignature(input: VerifyWebhookSignatureInput): Promise<boolean> {
  if (
    input.secret.length === 0 ||
    input.timestamp.length === 0 ||
    input.nonce.length === 0 ||
    input.envelopeTo.length === 0 ||
    input.bodySha256.length !== SHA256_HEX_LENGTH ||
    input.signature.length !== SHA256_HEX_LENGTH ||
    !HEX_REGEX.test(input.bodySha256) ||
    !HEX_REGEX.test(input.signature)
  ) {
    return false;
  }

  const canonicalString = buildWebhookCanonicalString({
    timestamp: input.timestamp,
    nonce: input.nonce,
    envelopeFrom: input.envelopeFrom.trim().toLowerCase(),
    envelopeTo: input.envelopeTo.trim().toLowerCase(),
    bodySha256: input.bodySha256.toLowerCase(),
  });
  const expectedSignature = await computeHmacSha256Hex(input.secret, canonicalString);
  return constantTimeEqualHex(expectedSignature, input.signature);
}
