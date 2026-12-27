import { afterEach, describe, expect, it } from "vitest";
import { FakeProvider } from "../src/ai/fake.js";
import type { LlmProvider } from "../src/ai/provider.js";
import { cleanReplies } from "../src/services/suggest.js";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => t?.app.close());

async function setUp(kind: (typeof storeKinds)[number], llm: LlmProvider | null = new FakeProvider()) {
  t = await makeApp(kind, { llm });
  const asha = await signIn(t, "asha@x.io");
  const ravi = await signIn(t, "ravi@x.io");
  const chat = (
    await t.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })
  ).json();
  const say = async (token: string, body: string) =>
    (await t.app.inject({ method: "POST", url: `/api/chats/${chat.id}/messages`, headers: bearer(token), payload: { body } })).json();
  const suggest = (token: string) =>
    t.app.inject({ method: "POST", url: `/api/chats/${chat.id}/suggest-replies`, headers: bearer(token) });
  return { asha, ravi, chat, say, suggest };
}

describe.each(storeKinds)("suggested replies (%s store)", (kind) => {
  it("drafts three replies to the latest message, asking for JSON and showing the reader's own style", async () => {
    const llm = new FakeProvider();
    const { asha, ravi, say, suggest } = await setUp(kind, llm);
    await say(ravi.token, "yo whats up 😄");
    await say(asha.token, "Dinner Friday at 8?");

    const res = await suggest(ravi.token);
    expect(res.statusCode).toBe(200);
    const { suggestions, provider } = res.json();
    expect(provider).toBe("fake");
    expect(suggestions).toHaveLength(3);
    expect(suggestions[0]).toContain("Dinner Friday at 8?");

    const sent = llm.requests[0]!;
    expect(sent.jsonSchema).toMatchObject({ type: "object", required: ["replies"] });
    expect(sent.prompt).toContain("ravi (the reader): yo whats up 😄");
    expect(sent.system).toContain("Never invent facts");
  });

  it("has nothing to suggest when you spoke last, and reuses answers", async () => {
    const llm = new FakeProvider();
    const { asha, ravi, say, suggest } = await setUp(kind, llm);
    expect((await suggest(ravi.token)).json().suggestions).toEqual([]); // empty chat
    await say(asha.token, "hi");
    await suggest(ravi.token);
    await suggest(ravi.token);
    expect(llm.requests).toHaveLength(1);
    await say(ravi.token, "hey");
    expect((await suggest(ravi.token)).json().suggestions).toEqual([]);
    expect(llm.requests).toHaveLength(1);
  });

  it("rejects answers in the wrong shape, non-members, and servers without AI", async () => {
    const bad: LlmProvider = { name: "claude", complete: async () => ({ text: "Sure! Here are some replies", model: "m" }) };
    const { asha, ravi, say, suggest } = await setUp(kind, bad);
    await say(asha.token, "hi");
    expect((await suggest(ravi.token)).statusCode).toBe(422);
    const zoe = await signIn(t, "zoe@x.io");
    expect((await suggest(zoe.token)).statusCode).toBe(404);
    await t.app.close();

    const off = await setUp(kind, null);
    expect((await off.suggest(off.ravi.token)).statusCode).toBe(404);
  });
});

describe("cleaning drafts", () => {
  it("strips list markers and quotes, drops empties and repeats, keeps three", () => {
    expect(cleanReplies(['1. "Sounds good!"', "- sounds good!", "  ", "• Can't, sorry", "Maybe Saturday?", "Fourth"])).toEqual([
      "Sounds good!",
      "Can't, sorry",
      "Maybe Saturday?",
    ]);
  });
});
