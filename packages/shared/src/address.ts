import {
  BASE32_ALPHABET,
  LOCAL_PART_ENTROPY_BYTES,
  LOCAL_PART_LENGTH,
  RESERVED_LOCAL_PARTS,
} from "./constants";

const GENERATED_LOCAL_PART_REGEX = new RegExp(`^[${BASE32_ALPHABET}]{${LOCAL_PART_LENGTH}}$`);
const CUSTOM_LOCAL_PART_REGEX = /^[a-z0-9](?:[a-z0-9._-]*[a-z0-9])?$/;
const SAFE_LOCAL_PART_REGEX = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+$/;
const CONTROL_OR_WHITESPACE_REGEX = /[\u0000-\u0020\u007f]/;

export interface ParsedRecipientAddress {
  fullAddress: string;
  localPart: string;
  domain: string;
}

export function normalizeEmailAddress(raw: string): string {
  return raw.trim().toLowerCase();
}

export function isValidGeneratedLocalPart(localPart: string): boolean {
  return GENERATED_LOCAL_PART_REGEX.test(localPart);
}

export function isValidLocalPart(localPart: string): boolean {
  return isValidGeneratedLocalPart(localPart);
}

export function isReservedLocalPart(localPart: string): boolean {
  return RESERVED_LOCAL_PARTS.includes(localPart.trim().toLowerCase());
}

/** Owner-chosen names. Expects an already trimmed, lowercased value. */
export function isValidCustomLocalPart(localPart: string): boolean {
  return (
    localPart.length >= 2 &&
    localPart.length <= 64 &&
    !localPart.includes("..") &&
    CUSTOM_LOCAL_PART_REGEX.test(localPart)
  );
}

export function isSafeLocalPart(localPart: string): boolean {
  if (localPart.length === 0 || localPart.length > 64) {
    return false;
  }
  if (localPart.startsWith(".") || localPart.endsWith(".") || localPart.includes("..")) {
    return false;
  }
  return SAFE_LOCAL_PART_REGEX.test(localPart);
}

export function parseRecipientAddress(
  recipient: string,
  expectedDomain: string,
): ParsedRecipientAddress | null {
  const normalizedRecipient = normalizeEmailAddress(recipient);
  const normalizedExpectedDomain = normalizeEmailAddress(expectedDomain);

  if (
    normalizedRecipient.length === 0 ||
    normalizedRecipient.length > 254 ||
    normalizedExpectedDomain.length === 0 ||
    CONTROL_OR_WHITESPACE_REGEX.test(normalizedRecipient) ||
    normalizedRecipient.includes("<") ||
    normalizedRecipient.includes(">") ||
    normalizedRecipient.includes(",") ||
    normalizedRecipient.includes('"')
  ) {
    return null;
  }

  const atIndex = normalizedRecipient.indexOf("@");
  if (atIndex <= 0 || atIndex !== normalizedRecipient.lastIndexOf("@")) {
    return null;
  }

  const localPart = normalizedRecipient.slice(0, atIndex);
  const domain = normalizedRecipient.slice(atIndex + 1);

  if (domain !== normalizedExpectedDomain || !isSafeLocalPart(localPart)) {
    return null;
  }

  return {
    fullAddress: `${localPart}@${domain}`,
    localPart,
    domain,
  };
}

export function encodeBase32128Bit(bytes: Uint8Array): string {
  if (bytes.byteLength !== LOCAL_PART_ENTROPY_BYTES) {
    throw new RangeError(
      `Expected exactly ${LOCAL_PART_ENTROPY_BYTES} bytes for 128-bit Base32 encoding, received ${bytes.byteLength}.`,
    );
  }

  let output = "";
  let buffer = 0;
  let bitsLeft = 0;

  for (let i = 0; i < bytes.byteLength; i += 1) {
    const byte = bytes[i];
    if (byte === undefined) {
      throw new RangeError("Unexpected missing byte during Base32 encoding.");
    }
    buffer = (buffer << 8) | byte;
    bitsLeft += 8;

    while (bitsLeft >= 5) {
      bitsLeft -= 5;
      const index = (buffer >>> bitsLeft) & 0x1f;
      const char = BASE32_ALPHABET[index];
      if (char === undefined) {
        throw new Error("Base32 alphabet index out of range.");
      }
      output += char;
      buffer &= (1 << bitsLeft) - 1;
    }
  }

  if (bitsLeft > 0) {
    const index = (buffer << (5 - bitsLeft)) & 0x1f;
    const char = BASE32_ALPHABET[index];
    if (char === undefined) {
      throw new Error("Base32 alphabet index out of range.");
    }
    output += char;
  }

  return output;
}
