import { afterEach, describe, expect, it } from "vitest";
import { Signer } from "../src/auth/signed.js";
import { ReplyAddresses, bareAddress, extractReply } from "../src/mail/inbound.js";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => t?.app.close());

const SECRET = "inbound-secret-for-tests";
const env = { REPLY_DOMAIN: "reply.postbox.test", INBOUND_SECRET: SECRET, APP_URL: "https://postbox.test" };

async function setUp(kind: (typeof storeKinds)[number]) {
  t = await makeApp(kind, { env });
  const asha = await signIn(t, "asha@x.io");
  const ravi = await signIn(t, "ravi@x.io");
  const chat = (
    await t.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })
  ).json();
  const inbound = (payload: object, secret = SECRET) =>
    t.app.inject({ method: "POST", url: "/api/inbound/email", headers: { "x-postbox-inbound-secret": secret }, payload });
  const history = async () =>
    (await t.app.inject({ method: "GET", url: `/api/chats/${chat.id}/messages`, headers: bearer(asha.token) })).json();
  return { asha, ravi, chat, inbound, history };
}

describe.each(storeKinds)("reply by email (%s store)", (kind) => {
  it("puts a reply address in a one-chat digest, and a reply to it posts in the chat", async () => {
    const { asha, ravi, chat, inbound, history } = await setUp(kind);
    await t.app.inject({ method: "POST", url: `/api/chats/${chat.id}/messages`, headers: bearer(asha.token), payload: { body: "Dinner Friday?" } });
    await t.ctx.digest.runOnce(new Date(Date.now() + 3600_000));
    const digest = t.mailer.list().find((m) => m.to === "ravi@x.io" && /unread/.test(m.subject))!;
    expect(digest.text).toContain("Or reply to this email");
    const address = t.ctx.replies!.for(ravi.user.id, chat.id);
    expect(address).toMatch(/^r-[a-z0-9_.]+@reply\.postbox\.test$/);

    const res = await inbound({
      from: "Ravi <Ravi@X.io>",
      to: [address],
      messageId: "<abc@mail.x.io>",
      text: "Yes! 8pm works.\n\nOn Sat, Dec 27, 2026 at 5:01 PM asha <noreply@postbox.test> wrote:\n> Dinner Friday?\n",
    });
    expect(res.statusCode).toBe(201);
    const last = (await history()).at(-1);
    expect(last).toMatchObject({ body: "Yes! 8pm works.", senderId: ravi.user.id });

    // The forwarder retries: same Message-ID, no second message.
    const again = await inbound({ from: "ravi@x.io", to: address, messageId: "<abc@mail.x.io>", text: "Yes! 8pm works." });
    expect(again.statusCode).toBe(200);
    expect(await history()).toHaveLength(2);
  });

  it("refuses a wrong secret, a tampered address, another sender, and empty replies", async () => {
    const { asha, ravi, chat, inbound } = await setUp(kind);
    const address = t.ctx.replies!.for(ravi.user.id, chat.id);
    const ok = { from: "ravi@x.io", to: address, text: "hello" };
    expect((await inbound(ok, "wrong-secret-wrong-secret")).statusCode).toBe(401);
    // Someone edits the address to post as Asha instead.
    const tampered = address.replace(ravi.user.id, asha.user.id);
    expect((await inbound({ ...ok, to: tampered })).statusCode).toBe(404);
    expect((await inbound({ ...ok, from: "mallory@evil.io" })).statusCode).toBe(403);
    expect((await inbound({ ...ok, text: "> only quoted text" })).statusCode).toBe(422);
  });

  it("refuses replies to a chat the person isn't in", async () => {
    const { chat, inbound } = await setUp(kind);
    const zoe = await signIn(t, "zoe@x.io");
    const address = t.ctx.replies!.for(zoe.user.id, chat.id);
    expect((await inbound({ from: "zoe@x.io", to: address, text: "let me in" })).statusCode).toBe(404);
  });
});

describe("reply parsing", () => {
  it("keeps only the new text", () => {
    expect(extractReply("Sounds good\r\n\r\nOn Sat, Dec 27, 2026 at 5:01 PM Asha\r\n<a@x.io> wrote:\r\n> hi")).toBe("Sounds good");
    expect(extractReply("Sure\n\n-----Original Message-----\nFrom: Asha")).toBe("Sure");
    expect(extractReply("Ok\n\nFrom: Asha <a@x.io>\nSent: Saturday\nTo: Ravi")).toBe("Ok");
    expect(extractReply("Line one\nline two\n-- \nRavi\nSent from my phone")).toBe("Line one\nline two");
    expect(extractReply("On my way!\n> earlier")).toBe("On my way!");
    expect(bareAddress("Asha Rao <Asha@X.io>")).toBe("asha@x.io");
  });

  it("only accepts addresses it signed, for its own domain", () => {
    const a = new ReplyAddresses(new Signer("secret-0123456789abcdef"), "reply.postbox.test");
    const addr = a.for("usr_1", "cht_1");
    expect(a.parse(addr)).toEqual({ chatId: "cht_1", userId: "usr_1" });
    expect(a.parse(addr.toUpperCase())).toEqual({ chatId: "cht_1", userId: "usr_1" });
    expect(a.parse(addr.replace("reply.postbox.test", "evil.test"))).toBeNull();
    expect(new ReplyAddresses(new Signer("another-secret-0000000"), "reply.postbox.test").parse(addr)).toBeNull();
  });
});
