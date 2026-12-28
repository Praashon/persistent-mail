export interface SenderDisplay {
  name: string;
  email: string | null;
  initial: string;
}

// Control characters plus the bidi marks that can visually reverse a name or address.
const UNSAFE_CHARS_REGEX = /[\u0000-\u001f\u007f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const EMAIL_REGEX = /^[^\s<>"@]+@[^\s<>"@]+$/;

function clean(value: string | null): string {
  return (value ?? "").replace(/\s+/g, " ").replace(UNSAFE_CHARS_REGEX, "").trim();
}

function stripQuotes(value: string): string {
  let result = value;
  while (result.length >= 2 && /^["']/.test(result) && result.endsWith(result.charAt(0))) {
    result = result.slice(1, -1).trim();
  }
  return result.replace(/\\(["\\])/g, "$1");
}

/**
 * Splits a stored From value into parts for display. The result is plain text from an untrusted
 * sender: render it as text only, and never use it to decide who sent a message.
 */
export function parseSenderDisplay(
  sender: string | null,
  envelopeFrom: string | null,
): SenderDisplay {
  const raw = clean(sender) || clean(envelopeFrom);

  let name = raw;
  let email: string | null = EMAIL_REGEX.test(raw) ? raw : null;
  // Uses the last <...>: a display name may contain a fake address of its own.
  const open = raw.lastIndexOf("<");
  if (open !== -1 && raw.endsWith(">")) {
    const address = raw.slice(open + 1, -1).trim();
    if (address === "" || EMAIL_REGEX.test(address)) {
      name = raw.slice(0, open).trim();
      email = address || null;
    }
  }
  name = stripQuotes(name) || email || "";

  const firstCharacter = /[\p{L}\p{N}]/u.exec(name) ?? /[\p{L}\p{N}]/u.exec(email ?? "");
  return {
    name: name || "Unknown sender",
    email,
    initial: firstCharacter?.[0].toUpperCase().charAt(0) || "?",
  };
}

/** False when the name already is the address, so it is not shown twice. */
export function hasSeparateEmail({ name, email }: SenderDisplay): boolean {
  return email !== null && email.toLowerCase() !== name.toLowerCase();
}
