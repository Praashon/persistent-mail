import { existsSync } from "node:fs";
import { getDb } from "@/lib/db/client";
import { runMigrations } from "@/lib/db/migrate";

async function main(): Promise<void> {
  // Variables already set in the shell win over the file.
  if (existsSync(".env.local")) {
    process.loadEnvFile(".env.local");
  }
  const db = getDb();
  try {
    const result = await runMigrations(db);
    console.log(
      JSON.stringify({
        event: "db_migrate_complete",
        applied: result.applied,
        skipped: result.skipped,
      }),
    );
  } finally {
    await db.close();
  }
}

main().catch((error: unknown) => {
  const message = error instanceof Error ? error.message : "Migration failed.";
  console.error(JSON.stringify({ event: "db_migrate_error", message }));
  process.exitCode = 1;
});
