import { afterEach, describe, expect, it } from "vitest";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";
import { closeSockets, connect, listen } from "./socket.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => {
  closeSockets();
  await t?.app.close();
});

const HOUR = 60 * 60 * 1000;
// A fixed starting point, so "an hour later" never lands in the same millisecond as "now".
const start = Date.now();
const later = (ms: number) => new Date(start + ms + 1000);

async function setUp(kind: (typeof storeKinds)[number]) {
  t = await makeApp(kind);
  const asha = await signIn(t, "asha@x.io");
  const ravi = await signIn(t, "ravi@x.io");
  const chat = (
    await t.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })
  ).json();
  const say = async (token: string, body: string) =>
    (await t.app.inject({ method: "POST", url: `/api/chats/${chat.id}/messages`, headers: bearer(token), payload: { body } })).json();
  const digests = (to = "ravi@x.io") => t.mailer.list().filter((m) => m.to === to && /unread message/.test(m.subject));
  return { asha, ravi, chat, say, digests };
}

describe.each(storeKinds)("email digests (%s store)", (kind) => {
  it("emails someone who's away about unread messages, once per period", async () => {
    const { asha, say, digests } = await setUp(kind);
    await say(asha.token, "Dinner Friday?");
    await say(asha.token, "8pm at Nona's");

    expect(await t.ctx.digest.runOnce(later(31 * 60_000))).toBe(1);
    const [mail] = digests();
    expect(mail!.subject).toBe("2 unread messages from asha");
    expect(mail!.text).toContain("asha: Dinner Friday?");
    expect(mail!.text).toContain("asha: 8pm at Nona's");
    expect(mail!.text).toMatch(/stop these emails: http.*\/api\/digest\/unsubscribe\?u=/);

    // Nothing new: no second email, even after the hour.
    expect(await t.ctx.digest.runOnce(later(2 * HOUR))).toBe(0);
    // A new message: only after the hour since the last one.
    await say(asha.token, "Booked!");
    expect(await t.ctx.digest.runOnce(later(45 * 60_000))).toBe(0);
    expect(await t.ctx.digest.runOnce(later(3 * HOUR))).toBe(1);
    const second = digests()[0]!;
    expect(second.subject).toBe("1 unread message from asha");
    expect(second.text).not.toContain("Dinner Friday?"); // already in the first digest
  });

  it("skips messages you've read, and people who are online", async () => {
    const { asha, ravi, chat, say, digests } = await setUp(kind);
    const m = await say(asha.token, "seen this one");
    await t.app.inject({ method: "POST", url: `/api/chats/${chat.id}/receipts`, headers: bearer(ravi.token), payload: { readUpTo: m.id } });
    expect(await t.ctx.digest.runOnce(later(HOUR))).toBe(0);

    await say(asha.token, "new one");
    const port = await listen(t.app);
    const tab = connect(port, ravi.token);
    await tab.next("hello");
    expect(await t.ctx.digest.runOnce(later(HOUR))).toBe(0); // Postbox is open
    expect(digests()).toHaveLength(0);
  });

  it("respects the setting, and the unsubscribe link turns it off", async () => {
    const { asha, ravi, say, digests } = await setUp(kind);
    const set = await t.app.inject({ method: "PUT", url: "/api/me/notifications", headers: bearer(ravi.token), payload: { emailDigest: "daily" } });
    expect(set.json().emailDigest).toBe("daily");
    await say(asha.token, "hello");
    expect(await t.ctx.digest.runOnce(later(HOUR))).toBe(1);
    await say(asha.token, "again");
    expect(await t.ctx.digest.runOnce(later(3 * HOUR))).toBe(0); // daily
    expect(await t.ctx.digest.runOnce(later(25 * HOUR + 60_000))).toBe(1);

    const link = digests()[0]!.text.match(/(\/api\/digest\/unsubscribe\?\S+)/)![1]!;
    expect((await t.app.inject({ method: "GET", url: link })).body).toContain("Stop these emails"); // only a button
    expect((await t.app.inject({ method: "GET", url: "/api/me", headers: bearer(ravi.token) })).json().emailDigest).toBe("daily");
    const done = await t.app.inject({
      method: "POST",
      url: link,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "List-Unsubscribe=One-Click",
    });
    expect(done.statusCode).toBe(200);
    expect((await t.app.inject({ method: "GET", url: "/api/me", headers: bearer(ravi.token) })).json().emailDigest).toBe("off");

    const forged = link.replace(/s=[^&]+/, "s=AAAAAAAAAAAAAAAAAAAAAA");
    expect((await t.app.inject({ method: "POST", url: forged })).statusCode).toBe(400);
  });
});

describe("digest email", () => {
  it("escapes message text in the HTML version", async () => {
    const { digestEmail } = await import("../src/mail/templates.js");
    const mail = digestEmail(
      "ravi@x.io",
      "Ravi",
      1,
      [{ title: "Asha", lines: ['Asha: <img src=x onerror="alert(1)">'], more: 0 }],
      { app: "https://postbox.dev", unsubscribe: "https://postbox.dev/u" },
      "hourly",
    );
    expect(mail.html).toContain("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
    expect(mail.html).not.toContain("<img");
    expect(mail.headers?.["List-Unsubscribe-Post"]).toBe("List-Unsubscribe=One-Click");
  });
});
