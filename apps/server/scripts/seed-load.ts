/**
 * Creates users, paired direct chats and session tokens for the load test,
 * straight in the database (the sign-in flow is rate limited per IP on
 * purpose, so a load test can't go through it a thousand times).
 *
 *   DATABASE_URL=... JWT_SECRET=<same as the servers> \
 *     npx tsx scripts/seed-load.ts 2000 ../../load/users.json
 *
 * Writes [{ token, userId, chatId }] for k6. Only ever point this at a
 * throwaway database: it adds thousands of accounts.
 */
import { writeFileSync } from "node:fs";
import { SessionService } from "../src/auth/sessions.js";
import { openDatabase } from "../src/db/index.js";
import { newId } from "../src/ids.js";
import { PostgresStore } from "../src/store/postgres.js";

const count = Number(process.argv[2] ?? 1000);
const out = process.argv[3] ?? "users.json";
const { DATABASE_URL, JWT_SECRET } = process.env;
if (!DATABASE_URL || !JWT_SECRET) throw new Error("Set DATABASE_URL and JWT_SECRET (the servers' secret).");
if (count % 2) throw new Error("Use an even number: users are seeded in pairs.");

const db = await openDatabase({ databaseUrl: DATABASE_URL, pgliteDir: "" });
const store = new PostgresStore(db.db);
const sessions = new SessionService(store, JWT_SECRET, "1d");
const run = Date.now().toString(36);
const rows: Array<{ token: string; userId: string; chatId: string }> = [];

for (let i = 0; i < count; i += 2) {
  const pair = await Promise.all(
    [i, i + 1].map(async (n) => {
      const user = await store.upsertUserByEmail(`load-${run}-${n}@load.test`);
      await store.markJoined(user.id, new Date());
      await store.setUsername(user.id, `l${run}_${n}`.slice(0, 20));
      return user;
    }),
  );
  const ids = pair.map((u) => u.id);
  const chat = await store.createChat(
    { id: newId("cht"), kind: "direct", name: null, createdBy: ids[0]!, createdAt: new Date(), directKey: [...ids].sort().join(":") },
    ids,
  );
  for (const user of pair) {
    const { token } = await sessions.create(user.id, "k6 load test");
    rows.push({ token, userId: user.id, chatId: chat.id });
  }
  if ((i + 2) % 500 === 0) console.log(`${i + 2} users`);
}

writeFileSync(out, JSON.stringify(rows));
console.log(`Wrote ${rows.length} users in ${rows.length / 2} chats to ${out}`);
await db.close();
