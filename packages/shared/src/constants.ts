export const DEFAULT_MAX_ACCOUNTS = 1;
export const DEFAULT_MAX_INBOXES_PER_ACCOUNT = 30;
export const DEFAULT_MAX_ACTIVE_INBOXES_GLOBAL = 30;
export const DEFAULT_SESSION_MAX_AGE_DAYS = 180;
export const DEFAULT_MAX_MESSAGES_PER_INBOX = 100;
export const DEFAULT_MAX_RAW_EMAIL_BYTES = 2_097_152;
export const DEFAULT_MAX_STORED_BODY_BYTES = 65_536;
export const WEBHOOK_REPLAY_WINDOW_SECONDS = 300;
/** Names the owner cannot claim as an inbox: existing mail plus standard role addresses. */
export const RESERVED_LOCAL_PARTS: readonly string[] = [
  "hi",
  "postmaster",
  "abuse",
  "mailer-daemon",
];
export const LOCAL_PART_LENGTH = 26;
export const LOCAL_PART_ENTROPY_BYTES = 16;
export const BASE32_ALPHABET = "abcdefghijklmnopqrstuvwxyz234567";
export const DEFAULT_DB_QUOTA_BYTES = 1_000_000_000;
export const DEFAULT_QUOTA_PROVISIONING_STOP_PCT = 75;
export const DEFAULT_QUOTA_WRITE_PAUSE_PCT = 90;
export const INVITE_EXPIRY_DAYS = 7;
export const INVITE_REQUEST_RETENTION_DAYS = 30;
export const AUDIT_RETENTION_DAYS = 90;
export const RATE_LIMIT_BUCKET_TTL_HOURS = 48;
export const EVICTION_WARNING_THRESHOLD = 90;
export const PAIRING_CODE_TTL_SECONDS = 300;

export const WEBHOOK_HEADERS = {
  timestamp: "x-pm-timestamp",
  nonce: "x-pm-nonce",
  envelopeFrom: "x-pm-envelope-from",
  envelopeTo: "x-pm-envelope-to",
  bodySha256: "x-pm-body-sha256",
  signature: "x-pm-signature",
} as const;

export type WebhookHeaderName = (typeof WEBHOOK_HEADERS)[keyof typeof WEBHOOK_HEADERS];
