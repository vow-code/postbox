import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { openDatabase } from "../src/db/index.js";
import { newId } from "../src/ids.js";
import { PostgresStore } from "../src/store/postgres.js";

const dir = mkdtempSync(join(tmpdir(), "postbox-pglite-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("persistence", () => {
  it("keeps users, chats and messages across a restart", async () => {
    const first = await openDatabase({ pgliteDir: dir });
    const store = new PostgresStore(first.db);
    const asha = await store.upsertUserByEmail("asha@x.io");
    const ravi = await store.upsertUserByEmail("ravi@x.io");
    const directKey = [asha.id, ravi.id].sort().join(":");
    const chat = await store.createChat(
      { id: newId("cht"), kind: "direct", name: null, createdBy: asha.id, createdAt: new Date(), directKey },
      [asha.id, ravi.id],
    );
    await store.addMessage({ id: newId("msg"), chatId: chat.id, senderId: asha.id, body: "still here?", clientId: null, kind: "user", replyToId: null,
      editedAt: null,
      deletedAt: null, createdAt: new Date() });
    await first.close();

    // "Restart": open the same folder again. Migrations are a no-op the second time.
    const second = await openDatabase({ pgliteDir: dir });
    const again = new PostgresStore(second.db);
    expect((await again.findUserByEmail("ravi@x.io"))?.id).toBe(ravi.id);
    expect((await again.listChatsForUser(ravi.id)).map((c) => c.id)).toEqual([chat.id]);
    expect((await again.lastMessage(chat.id))?.body).toBe("still here?");
    await second.close();
  });

  it("gives two racing invites of the same email one user, and one direct chat per pair", async () => {
    const handle = await openDatabase({ pgliteDir: "memory://" });
    const store = new PostgresStore(handle.db);
    const [a, b] = await Promise.all([store.upsertUserByEmail("same@x.io"), store.upsertUserByEmail("same@x.io")]);
    expect(a.id).toBe(b.id);

    const other = await store.upsertUserByEmail("other@x.io");
    const directKey = [a.id, other.id].sort().join(":");
    const make = () =>
      store.createChat(
        { id: newId("cht"), kind: "direct", name: null, createdBy: a.id, createdAt: new Date(), directKey },
        [a.id, other.id],
      );
    const [c1, c2] = await Promise.all([make(), make()]);
    expect(c1.id).toBe(c2.id);
    expect(await store.listMemberIds(c1.id)).toHaveLength(2);
    await handle.close();
  });
});
