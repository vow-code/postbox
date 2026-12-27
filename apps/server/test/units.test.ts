import { describe, expect, it } from "vitest";
import { codeMatches, generateCode, hashCode } from "../src/auth/codes.js";
import { RateLimiter } from "../src/auth/rate-limit.js";
import { newId } from "../src/ids.js";
import { Hub, type Socket } from "../src/realtime/hub.js";
import { TypingRelay } from "../src/realtime/typing.js";
import { MemoryStore } from "../src/store/memory.js";

describe("building blocks", () => {
  it("generates 6 digit codes and compares hashes", () => {
    for (let i = 0; i < 200; i++) expect(generateCode()).toMatch(/^\d{6}$/);
    const h = hashCode("a@x.io", "123456");
    expect(codeMatches(h, "a@x.io", "123456")).toBe(true);
    expect(codeMatches(h, "a@x.io", "123457")).toBe(false);
    expect(codeMatches(h, "b@x.io", "123456")).toBe(false);
  });

  it("makes ids that sort by creation time", () => {
    const ids = Array.from({ length: 500 }, () => newId("msg"));
    expect([...ids].sort()).toEqual(ids);
  });

  it("rate limiter resets after the window", () => {
    let now = 0;
    const rl = new RateLimiter(2, 1000, () => now);
    expect(rl.take("k")).toBe(true);
    expect(rl.take("k")).toBe(true);
    expect(rl.take("k")).toBe(false);
    now = 1001;
    expect(rl.take("k")).toBe(true);
  });

  it("relays typing again once the gap has passed", async () => {
    const store = new MemoryStore();
    const a = await store.upsertUserByEmail("a@x.io");
    const b = await store.upsertUserByEmail("b@x.io");
    const chat = await store.createChat(
      { id: "cht_1", kind: "direct", name: null, createdBy: a.id, createdAt: new Date(), directKey: "k" },
      [a.id, b.id],
    );
    const hub = new Hub();
    const got: string[] = [];
    const socket: Socket = { readyState: 1, send: (d) => got.push(d), close: () => {} };
    hub.add(b.id, socket);
    let now = 0;
    const relay = new TypingRelay(store, hub, 500, () => now);
    expect(await relay.typing(a.id, chat.id)).toBe(true);
    now = 499;
    expect(await relay.typing(a.id, chat.id)).toBe(false);
    now = 500;
    expect(await relay.typing(a.id, chat.id)).toBe(true);
    expect(got).toHaveLength(2);
    expect(await relay.typing(b.id, "cht_other")).toBe(false); // not a member
  });
});
