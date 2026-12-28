import {
  DEFAULT_DB_QUOTA_BYTES,
  DEFAULT_MAX_ACCOUNTS,
  DEFAULT_MAX_ACTIVE_INBOXES_GLOBAL,
  DEFAULT_MAX_INBOXES_PER_ACCOUNT,
  DEFAULT_MAX_MESSAGES_PER_INBOX,
  DEFAULT_MAX_RAW_EMAIL_BYTES,
  DEFAULT_MAX_STORED_BODY_BYTES,
  DEFAULT_QUOTA_PROVISIONING_STOP_PCT,
  DEFAULT_QUOTA_WRITE_PAUSE_PCT,
  DEFAULT_SESSION_MAX_AGE_DAYS,
} from "@persistent-mail/shared";
import { z } from "zod";

const domainSchema = z
  .string()
  .trim()
  .min(1)
  .regex(/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/i, {
    message: "must be a valid domain name",
  })
  .transform((value) => value.toLowerCase());

const positiveIntWithDefault = (fallback: number, max = Number.MAX_SAFE_INTEGER) =>
  z.preprocess(
    (value) => (value === undefined || value === "" ? fallback : value),
    z.coerce.number().int().positive().max(max),
  );

const pctWithDefault = (fallback: number) =>
  z.preprocess(
    (value) => (value === undefined || value === "" ? fallback : value),
    z.coerce.number().min(1).max(100),
  );

const envSchema = z
  .object({
    NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
    VERCEL_ENV: z.enum(["development", "preview", "production"]).optional(),
    DATABASE_URL: z.string().trim().min(1, "is required"),
    AUTH_SECRET: z.string().min(1, "is required"),
    AUTH_GOOGLE_ID: z.string().default(""),
    AUTH_GOOGLE_SECRET: z.string().default(""),
    OWNER_EMAIL: z
      .string()
      .trim()
      .email("must be a valid email address")
      .transform((value) => value.toLowerCase()),
    MAIL_DOMAIN: domainSchema,
    EMAIL_WEBHOOK_SECRET: z.string().min(1, "is required"),
    TURNSTILE_SECRET_KEY: z.string().default(""),
    NEXT_PUBLIC_TURNSTILE_SITE_KEY: z.string().default(""),
    // Checked by getPushConfig(), not here, so that a mistake cannot stop incoming mail.
    VAPID_PUBLIC_KEY: z.string().trim().default(""),
    VAPID_PRIVATE_KEY: z.string().trim().default(""),
    VAPID_SUBJECT: z.string().trim().default(""),
    // Checked by getFcmConfig(), for the same reason.
    FCM_PROJECT_ID: z.string().trim().default(""),
    FCM_CLIENT_EMAIL: z.string().trim().default(""),
    FCM_PRIVATE_KEY: z.string().trim().default(""),
    SESSION_MAX_AGE_DAYS: positiveIntWithDefault(DEFAULT_SESSION_MAX_AGE_DAYS, 365),
    MAX_ACCOUNTS: positiveIntWithDefault(DEFAULT_MAX_ACCOUNTS),
    MAX_INBOXES_PER_ACCOUNT: positiveIntWithDefault(DEFAULT_MAX_INBOXES_PER_ACCOUNT),
    MAX_ACTIVE_INBOXES_GLOBAL: positiveIntWithDefault(DEFAULT_MAX_ACTIVE_INBOXES_GLOBAL),
    MAX_MESSAGES_PER_INBOX: positiveIntWithDefault(DEFAULT_MAX_MESSAGES_PER_INBOX),
    MAX_RAW_EMAIL_BYTES: positiveIntWithDefault(DEFAULT_MAX_RAW_EMAIL_BYTES),
    MAX_STORED_BODY_BYTES: positiveIntWithDefault(DEFAULT_MAX_STORED_BODY_BYTES),
    CRON_SECRET: z.string().min(1, "is required"),
    DB_QUOTA_BYTES: positiveIntWithDefault(DEFAULT_DB_QUOTA_BYTES),
    QUOTA_PROVISIONING_STOP_PCT: pctWithDefault(DEFAULT_QUOTA_PROVISIONING_STOP_PCT),
    QUOTA_WRITE_PAUSE_PCT: pctWithDefault(DEFAULT_QUOTA_WRITE_PAUSE_PCT),
    DEV_AUTH_BYPASS: z
      .enum(["true", "false"])
      .optional()
      .transform((value) => value === "true"),
  })
  .superRefine((data, ctx) => {
    const isProduction = data.NODE_ENV === "production" || data.VERCEL_ENV === "production";
    if (data.DEV_AUTH_BYPASS && isProduction) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["DEV_AUTH_BYPASS"],
        message: "cannot be enabled in production",
      });
    }

    if (!data.DEV_AUTH_BYPASS || isProduction) {
      if (data.AUTH_GOOGLE_ID.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["AUTH_GOOGLE_ID"],
          message: "is required when DEV_AUTH_BYPASS is disabled",
        });
      }
      if (data.AUTH_GOOGLE_SECRET.trim().length === 0) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["AUTH_GOOGLE_SECRET"],
          message: "is required when DEV_AUTH_BYPASS is disabled",
        });
      }
    }

    if (data.QUOTA_PROVISIONING_STOP_PCT > data.QUOTA_WRITE_PAUSE_PCT) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["QUOTA_PROVISIONING_STOP_PCT"],
        message: "must be less than or equal to QUOTA_WRITE_PAUSE_PCT",
      });
    }
  });

export type AppEnv = z.infer<typeof envSchema>;

let cachedEnv: AppEnv | null = null;

export function parseEnv(raw: Record<string, string | undefined>): AppEnv {
  const isProduction = raw.NODE_ENV === "production" || raw.VERCEL_ENV === "production";
  if (raw.DEV_AUTH_BYPASS === "true" && isProduction) {
    throw new Error(
      "Invalid environment configuration: DEV_AUTH_BYPASS cannot be enabled in production.",
    );
  }

  const normalizedInput = {
    ...raw,
    VERCEL_ENV: raw.VERCEL_ENV === "" ? undefined : raw.VERCEL_ENV,
    DEV_AUTH_BYPASS: raw.DEV_AUTH_BYPASS === "" ? undefined : raw.DEV_AUTH_BYPASS,
  };

  const result = envSchema.safeParse(normalizedInput);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "env"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }

  return result.data;
}

export function getEnv(): AppEnv {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function resetEnvForTests(): void {
  cachedEnv = null;
}

export function isDevAuthBypassEnabled(
  env?: Pick<AppEnv, "NODE_ENV" | "VERCEL_ENV" | "DEV_AUTH_BYPASS">,
): boolean {
  const target = env ?? getEnv();
  if (target.NODE_ENV === "production" || target.VERCEL_ENV === "production") {
    return false;
  }
  return target.DEV_AUTH_BYPASS;
}
