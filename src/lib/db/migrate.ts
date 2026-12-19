import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import type { DbClient } from "./client";

export interface MigrationResult {
  applied: string[];
  skipped: string[];
}

export function getDefaultMigrationsDir(): string {
  return path.resolve(process.cwd(), "db", "migrations");
}

export async function runMigrations(
  db: DbClient,
  migrationsDir: string = getDefaultMigrationsDir(),
): Promise<MigrationResult> {
  await db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version TEXT PRIMARY KEY,
      applied_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
  `);

  const appliedResult = await db.query<{ version: string }>(
    "SELECT version FROM schema_migrations ORDER BY version ASC",
  );
  const appliedSet = new Set(appliedResult.rows.map((row) => row.version));

  const entries = await readdir(migrationsDir, { withFileTypes: true });
  const sqlFiles = entries
    .filter((entry) => entry.isFile() && entry.name.endsWith(".sql"))
    .map((entry) => entry.name)
    .sort((a, b) => a.localeCompare(b));

  const applied: string[] = [];
  const skipped: string[] = [];

  for (const filename of sqlFiles) {
    if (appliedSet.has(filename)) {
      skipped.push(filename);
      continue;
    }

    const sql = await readFile(path.join(migrationsDir, filename), "utf8");
    await db.withTransaction(async (tx) => {
      await tx.exec(sql);
      await tx.query("INSERT INTO schema_migrations (version) VALUES ($1)", [filename]);
    });
    applied.push(filename);
  }

  return { applied, skipped };
}
