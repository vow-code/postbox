import { afterEach, describe, expect, it } from "vitest";
import { snippet, searchTerms } from "../src/services/chats.js";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => {
  await t?.app.close();
});

describe("search helpers", () => {
  it("keeps only words, lower-cased, at most 8", () => {
    expect(searchTerms("Dinner, FRIDAY!! dinner")).toEqual(["dinner", "friday"]);
    expect(searchTerms("a:* & !(b | c)")).toEqual(["a", "b", "c"]); // tsquery syntax can't get through
    expect(searchTerms("नमस्ते café")).toEqual(["नमस्ते", "café"]);
    expect(searchTerms("1 2 3 4 5 6 7 8 9 10")).toHaveLength(8);
  });

  it("marks matching words in a snippet around the first match", () => {
    expect(snippet("Let's book dinner on Friday", ["din", "fri"])).toEqual([
      { text: "Let's book ", match: false },
      { text: "dinner", match: true },
      { text: " on ", match: false },
      { text: "Friday", match: true },
    ]);
    const long = `${"word ".repeat(40)}target ${"tail ".repeat(40)}`;
    const pieces = snippet(long, ["target"]);
    expect(pieces[0]!.text.startsWith("…")).toBe(true);
    expect(pieces.at(-1)!.text.endsWith("…")).toBe(true);
    expect(pieces.find((p) => p.match)!.text).toBe("target");
    expect(pieces.map((p) => p.text).join("").length).toBeLessThan(160);
  });
});

describe.each(storeKinds)("search (%s store)", (kind) => {
  async function setUp() {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha@x.io");
    const ravi = await signIn(t, "ravi@x.io");
    const zoe = await signIn(t, "zoe@x.io");
    const req = (token: string, method: string, url: string, payload?: object) =>
      t.app.inject({ method: method as "GET", url, headers: bearer(token), payload });
    const withRavi = (await req(asha.token, "POST", "/api/chats", { emails: ["ravi@x.io"] })).json();
    const withZoe = (await req(asha.token, "POST", "/api/chats", { emails: ["zoe@x.io"] })).json();
    const say = async (token: string, chatId: string, body: string) =>
      (await req(token, "POST", `/api/chats/${chatId}/messages`, { body })).json();
    const search = async (token: string, q: string, extra = "") =>
      req(token, "GET", `/api/search?q=${encodeURIComponent(q)}${extra}`);
    return { asha, ravi, zoe, req, withRavi, withZoe, say, search };
  }

  it("finds words by prefix across your chats, newest first, with snippets", async () => {
    const { asha, ravi, zoe, withRavi, withZoe, say, search } = await setUp();
    await say(asha.token, withRavi.id, "Dinner on Friday?");
    await say(ravi.token, withRavi.id, "Friday works, dinner at 8");
    await say(zoe.token, withZoe.id, "Lunch on friday instead");
    await say(asha.token, withRavi.id, "Unrelated");

    const res = await search(asha.token, "fri din");
    expect(res.statusCode).toBe(200);
    const { results, hasMore } = res.json();
    expect(results.map((r: { message: { body: string } }) => r.message.body)).toEqual(["Friday works, dinner at 8", "Dinner on Friday?"]);
    expect(hasMore).toBe(false);
    expect(results[0].chatTitle).toBe("ravi");
    expect(results[0].snippet.filter((p: { match: boolean }) => p.match).map((p: { text: string }) => p.text)).toEqual(["Friday", "dinner"]);

    expect((await (await search(asha.token, "friday")).json()).results).toHaveLength(3);
    // Ravi isn't in the chat with Zoe.
    expect((await (await search(ravi.token, "friday")).json()).results).toHaveLength(2);
    // Words with accents and in other scripts.
    await say(asha.token, withZoe.id, "Café नमस्ते tomorrow");
    expect((await (await search(zoe.token, "cafe")).json()).results).toHaveLength(0); // no accent folding
    expect((await (await search(zoe.token, "caf")).json()).results).toHaveLength(1);
    expect((await (await search(zoe.token, "नमस्ते")).json()).results).toHaveLength(1);
  });

  it("limits to one chat, pages back, and skips deleted messages", async () => {
    const { asha, withRavi, withZoe, say, search, req } = await setUp();
    const ids: string[] = [];
    for (let i = 1; i <= 5; i++) ids.push((await say(asha.token, withRavi.id, `plan number ${i}`)).id);
    await say(asha.token, withZoe.id, "plan for zoe");

    const one = (await (await search(asha.token, "plan", `&chatId=${withZoe.id}`)).json()).results;
    expect(one.map((r: { message: { body: string } }) => r.message.body)).toEqual(["plan for zoe"]);

    const first = (await search(asha.token, "plan", `&chatId=${withRavi.id}&limit=2`)).json();
    expect(first.results.map((r: { message: { id: string } }) => r.message.id)).toEqual([ids[4], ids[3]]);
    expect(first.hasMore).toBe(true);
    const next = (await search(asha.token, "plan", `&chatId=${withRavi.id}&limit=2&before=${ids[3]}`)).json();
    expect(next.results.map((r: { message: { id: string } }) => r.message.id)).toEqual([ids[2], ids[1]]);

    await req(asha.token, "DELETE", `/api/chats/${withRavi.id}/messages/${ids[4]}`);
    const after = (await (await search(asha.token, "plan", `&chatId=${withRavi.id}`)).json()).results;
    expect(after.map((r: { message: { id: string } }) => r.message.id)).not.toContain(ids[4]);
  });

  it("rejects short queries and chats you're not in", async () => {
    const { zoe, withRavi, search } = await setUp();
    expect((await search(zoe.token, "a")).statusCode).toBe(400);
    expect((await search(zoe.token, "hello", `&chatId=${withRavi.id}`)).statusCode).toBe(404);
    expect((await search(zoe.token, "&&")).json()).toEqual({ results: [], hasMore: false });
  });
});
