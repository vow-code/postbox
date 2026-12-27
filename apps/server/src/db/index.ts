import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle as drizzlePg } from "drizzle-orm/node-postgres";
import { migrate as migratePg } from "drizzle-orm/node-postgres/migrator";
import { drizzle as drizzlePglite } from "drizzle-orm/pglite";
import { migrate as migratePglite } from "drizzle-orm/pglite/migrator";
import pg from "pg";
import type { Database } from "../store/postgres.js";
import * as schema from "./schema.js";

export interface DatabaseHandle {
  db: Database;
  /** Human-readable description for the startup log (no secrets). */
  kind: string;
  close(): Promise<void>;
}

/** Any fixed number; it names the lock that serialises migrations across servers. */
const MIGRATION_LOCK = 727_001;

/** The SQL migrations folder, from source (src/db) or from the bundle (dist). */
function migrationsFolder(): string {
  const candidates = [resolve(import.meta.dirname, "../../drizzle"), resolve(import.meta.dirname, "../drizzle")];
  const found = candidates.find((dir) => existsSync(resolve(dir, "meta/_journal.json")));
  if (!found) throw new Error(`Migrations folder not found (looked in ${candidates.join(", ")})`);
  return found;
}

/**
 * Opens the database and brings its schema up to date.
 * - DATABASE_URL set: a real Postgres server (production, or local Postgres/Docker).
 * - Otherwise: PGlite, Postgres compiled to WebAssembly, stored in a folder. No install needed.
 *   Use "memory://" as the folder for a throwaway in-memory database (tests).
 */
export async function openDatabase(opts: {
  databaseUrl?: string;
  pgliteDir: string;
  poolSize?: number;
  log?: (msg: string) => void;
}): Promise<DatabaseHandle> {
  if (opts.databaseUrl) {
    const pool = new pg.Pool({ connectionString: opts.databaseUrl, max: opts.poolSize ?? 10 });
    // An idle connection the database drops (Neon does after a while) emits
    // "error" on the pool; without a listener that would crash the process.
    // The pool replaces the connection by itself.
    pool.on("error", (err) => opts.log?.(`database connection dropped: ${err.message}`));
    // Several servers starting together must not migrate at the same time,
    // so migrations run while holding a Postgres advisory lock.
    const client = await pool.connect();
    try {
      await client.query("select pg_advisory_lock($1)", [MIGRATION_LOCK]);
      await migratePg(drizzlePg(client, { schema }), { migrationsFolder: migrationsFolder() });
    } finally {
      await client.query("select pg_advisory_unlock($1)", [MIGRATION_LOCK]).catch(() => {});
      client.release();
    }
    const db = drizzlePg(pool, { schema });
    return { db, kind: "postgres", close: () => pool.end() };
  }

  const inMemory = opts.pgliteDir.startsWith("memory://");
  const dir = inMemory ? opts.pgliteDir : resolve(opts.pgliteDir);
  if (!inMemory) mkdirSync(dir, { recursive: true });
  const client = new PGlite(dir);
  const db = drizzlePglite(client, { schema });
  await migratePglite(db, { migrationsFolder: migrationsFolder() });
  return { db, kind: inMemory ? "pglite (in memory)" : `pglite (${dir})`, close: () => client.close() };
}
