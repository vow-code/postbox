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
export async function openDatabase(opts: { databaseUrl?: string; pgliteDir: string }): Promise<DatabaseHandle> {
  if (opts.databaseUrl) {
    const pool = new pg.Pool({ connectionString: opts.databaseUrl, max: 10 });
    const db = drizzlePg(pool, { schema });
    await migratePg(db, { migrationsFolder: migrationsFolder() });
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
