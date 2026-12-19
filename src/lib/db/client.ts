import { PGlite } from "@electric-sql/pglite";
import { Pool as NeonPool, neonConfig } from "@neondatabase/serverless";
import pg from "pg";
import ws from "ws";

export interface DbQueryResult<T extends Record<string, unknown> = Record<string, unknown>> {
  rows: T[];
  rowCount: number | null;
}

export interface DbQueryable {
  query<T extends Record<string, unknown> = Record<string, unknown>>(
    text: string,
    params?: unknown[],
  ): Promise<DbQueryResult<T>>;
  exec(sql: string): Promise<void>;
}

export interface DbClient extends DbQueryable {
  withTransaction<T>(fn: (tx: DbQueryable) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export function createNeonDbClient(databaseUrl: string): DbClient {
  neonConfig.webSocketConstructor = ws;
  const pool = new NeonPool({ connectionString: databaseUrl });

  return {
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      params?: unknown[],
    ): Promise<DbQueryResult<T>> {
      const result = await pool.query<T>(text, params);
      return {
        rows: result.rows,
        rowCount: result.rowCount ?? null,
      };
    },
    async exec(sql: string): Promise<void> {
      await pool.query(sql);
    },
    async withTransaction<T>(fn: (tx: DbQueryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      const tx: DbQueryable = {
        async query<R extends Record<string, unknown> = Record<string, unknown>>(
          text: string,
          params?: unknown[],
        ): Promise<DbQueryResult<R>> {
          const result = await client.query<R>(text, params);
          return {
            rows: result.rows,
            rowCount: result.rowCount ?? null,
          };
        },
        async exec(sql: string): Promise<void> {
          await client.query(sql);
        },
      };

      try {
        await client.query("BEGIN");
        const value = await fn(tx);
        await client.query("COMMIT");
        return value;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Ignore rollback failure so the original error propagates cleanly.
        }
        throw error;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

export function createPgDbClient(databaseUrl: string): DbClient {
  const pool = new pg.Pool({ connectionString: databaseUrl });

  return {
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      params?: unknown[],
    ): Promise<DbQueryResult<T>> {
      const result = await pool.query<T>(text, params);
      return {
        rows: result.rows,
        rowCount: result.rowCount ?? null,
      };
    },
    async exec(sql: string): Promise<void> {
      await pool.query(sql);
    },
    async withTransaction<T>(fn: (tx: DbQueryable) => Promise<T>): Promise<T> {
      const client = await pool.connect();
      const tx: DbQueryable = {
        async query<R extends Record<string, unknown> = Record<string, unknown>>(
          text: string,
          params?: unknown[],
        ): Promise<DbQueryResult<R>> {
          const result = await client.query<R>(text, params);
          return {
            rows: result.rows,
            rowCount: result.rowCount ?? null,
          };
        },
        async exec(sql: string): Promise<void> {
          await client.query(sql);
        },
      };

      try {
        await client.query("BEGIN");
        const value = await fn(tx);
        await client.query("COMMIT");
        return value;
      } catch (error) {
        try {
          await client.query("ROLLBACK");
        } catch {
          // Ignore rollback failure so the original error propagates cleanly.
        }
        throw error;
      } finally {
        client.release();
      }
    },
    async close(): Promise<void> {
      await pool.end();
    },
  };
}

export function createPGliteDbClient(dataDir?: string): DbClient {
  const resolvedDataDir =
    dataDir && dataDir !== "memory" && dataDir !== ":memory:" ? dataDir : undefined;
  const pglite = resolvedDataDir ? new PGlite(resolvedDataDir) : new PGlite();

  let lockChain: Promise<void> = Promise.resolve();

  function runExclusive<T>(operation: () => Promise<T>): Promise<T> {
    const next = lockChain.then(operation, operation);
    lockChain = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  }

  const directTx: DbQueryable = {
    async query<T extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      params?: unknown[],
    ): Promise<DbQueryResult<T>> {
      const result = await pglite.query<T>(text, params);
      return {
        rows: result.rows,
        rowCount: result.affectedRows ?? result.rows.length,
      };
    },
    async exec(sql: string): Promise<void> {
      await pglite.exec(sql);
    },
  };

  return {
    query<T extends Record<string, unknown> = Record<string, unknown>>(
      text: string,
      params?: unknown[],
    ): Promise<DbQueryResult<T>> {
      return runExclusive(() => directTx.query<T>(text, params));
    },
    exec(sql: string): Promise<void> {
      return runExclusive(() => directTx.exec(sql));
    },
    withTransaction<T>(fn: (tx: DbQueryable) => Promise<T>): Promise<T> {
      return runExclusive(async () => {
        await pglite.exec("BEGIN");
        try {
          const value = await fn(directTx);
          await pglite.exec("COMMIT");
          return value;
        } catch (error) {
          try {
            await pglite.exec("ROLLBACK");
          } catch {
            // Ignore rollback failure so the original error propagates cleanly.
          }
          throw error;
        }
      });
    },
    async close(): Promise<void> {
      await lockChain;
      await pglite.close();
    },
  };
}

let testDbOverride: DbClient | null = null;
const globalForDb = globalThis as typeof globalThis & {
  __pmSingletonDb?: DbClient;
  __pmSingletonUrl?: string;
};

function isNeonHost(databaseUrl: string): boolean {
  try {
    const parsed = new URL(databaseUrl);
    return parsed.hostname === "neon.tech" || parsed.hostname.endsWith(".neon.tech");
  } catch {
    return false;
  }
}

export function createDbClientFromUrl(databaseUrl: string): DbClient {
  if (databaseUrl.startsWith("pglite://")) {
    const dataDir = databaseUrl.slice("pglite://".length).trim();
    return createPGliteDbClient(dataDir);
  }
  if (isNeonHost(databaseUrl)) {
    return createNeonDbClient(databaseUrl);
  }
  return createPgDbClient(databaseUrl);
}

export function getDb(): DbClient {
  if (testDbOverride) {
    return testDbOverride;
  }

  const databaseUrl = process.env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to initialize the database client.");
  }

  if (!globalForDb.__pmSingletonDb || globalForDb.__pmSingletonUrl !== databaseUrl) {
    globalForDb.__pmSingletonDb = createDbClientFromUrl(databaseUrl);
    globalForDb.__pmSingletonUrl = databaseUrl;
  }

  return globalForDb.__pmSingletonDb;
}

export function setDbForTests(db: DbClient | null): void {
  testDbOverride = db;
}
