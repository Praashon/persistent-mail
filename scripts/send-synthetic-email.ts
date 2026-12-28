import crypto from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { signWebhookRequest } from "@persistent-mail/shared";

const DEFAULT_WEBHOOK_URL = "http://127.0.0.1:3000/api/webhooks/email";
const DEFAULT_FROM_ADDRESS = "sender@example.com";
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

type ParsedArgs = {
  to: string;
  from: string;
  url: string;
  fixturePath?: string;
  allowRemote: boolean;
};

function usage(): string {
  return [
    "Usage: tsx scripts/send-synthetic-email.ts --to <address> [--fixture <path>] [--url <url>] [--from <address>] [--allow-remote]",
    "",
    "Requires EMAIL_WEBHOOK_SECRET in the environment or .env.local.",
    "Refuses non-localhost webhook URLs unless --allow-remote is explicitly specified.",
  ].join("\n");
}

function parseArgs(argv: string[]): ParsedArgs {
  let to = "";
  let from = DEFAULT_FROM_ADDRESS;
  let url = DEFAULT_WEBHOOK_URL;
  let fixturePath: string | undefined;
  let allowRemote = false;

  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--to") {
      to = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--from") {
      from = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--url") {
      url = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--fixture") {
      fixturePath = argv[i + 1] ?? "";
      i += 1;
    } else if (arg === "--allow-remote") {
      allowRemote = true;
    } else if (arg === "--help" || arg === "-h") {
      console.log(usage());
      process.exit(0);
    } else {
      throw new Error(`Unknown argument: ${arg}`);
    }
  }

  if (!to.trim()) {
    throw new Error("Missing required --to <address> argument.");
  }

  return {
    to: to.trim().toLowerCase(),
    from: from.trim().toLowerCase(),
    url: url.trim(),
    fixturePath: fixturePath?.trim() || undefined,
    allowRemote,
  };
}

function assertAllowedTargetUrl(rawUrl: string, allowRemote: boolean): URL {
  const parsed = new URL(rawUrl);
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error(`Unsupported URL protocol: ${parsed.protocol}`);
  }
  const hostname = parsed.hostname.toLowerCase();
  if (!LOCAL_HOSTS.has(hostname) && !allowRemote) {
    throw new Error(
      `Refusing to send synthetic email to non-localhost host "${hostname}" without --allow-remote.`,
    );
  }
  return parsed;
}

function buildDefaultSyntheticEmail(from: string, to: string): Uint8Array {
  const dateHeader = new Date().toUTCString();
  const messageId = `<synthetic-${crypto.randomUUID()}@example.com>`;
  const raw = [
    `Authentication-Results: mx.cloudflare.net; spf=pass; dkim=pass; dmarc=pass`,
    `From: Synthetic Sender <${from}>`,
    `To: <${to}>`,
    `Subject: Synthetic Verification Email`,
    `Date: ${dateHeader}`,
    `Message-ID: ${messageId}`,
    `MIME-Version: 1.0`,
    `Content-Type: text/plain; charset=utf-8`,
    ``,
    `This is a synthetic local test message.`,
    `Your verification code is: 482913`,
    `Verify link: https://example.com/verify?token=synthetic-demo-token`,
    ``,
  ].join("\r\n");

  return new TextEncoder().encode(raw);
}

async function main(): Promise<void> {
  // Variables already set in the shell win over the file.
  if (existsSync(".env.local")) {
    process.loadEnvFile(".env.local");
  }
  const args = parseArgs(process.argv.slice(2));
  const targetUrl = assertAllowedTargetUrl(args.url, args.allowRemote);

  const secret = process.env.EMAIL_WEBHOOK_SECRET ?? "";
  if (secret.length === 0) {
    throw new Error("EMAIL_WEBHOOK_SECRET environment variable is required.");
  }

  const rawBytes = args.fixturePath
    ? new Uint8Array(await readFile(path.resolve(process.cwd(), args.fixturePath)))
    : buildDefaultSyntheticEmail(args.from, args.to);

  const timestamp = String(Math.floor(Date.now() / 1000));
  const nonce = crypto.randomUUID();
  const signed = await signWebhookRequest({
    secret,
    timestamp,
    nonce,
    envelopeFrom: args.from,
    envelopeTo: args.to,
    bodyBytes: rawBytes,
  });

  const bodyBuffer = rawBytes.buffer.slice(
    rawBytes.byteOffset,
    rawBytes.byteOffset + rawBytes.byteLength,
  ) as ArrayBuffer;

  const response = await fetch(targetUrl, {
    method: "POST",
    headers: {
      "Content-Type": "application/octet-stream",
      ...signed.headers,
    },
    body: bodyBuffer,
  });

  const responseText = await response.text();
  console.log(
    JSON.stringify({
      status: response.status,
      ok: response.ok,
      nonce,
      bytes: rawBytes.byteLength,
      body: responseText.slice(0, 512),
    }),
  );

  if (!response.ok) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Failed to send synthetic email.");
  process.exit(1);
});
