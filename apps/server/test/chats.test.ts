import { afterEach, describe, expect, it } from "vitest";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => t?.app.close());

describe.each(storeKinds)("chats by email (%s store)", (kind) => {
  it("starts a direct chat by email and reuses it the second time", async () => {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha@x.io");
    await signIn(t, "ravi@x.io");

    const first = await t.app.inject({
      method: "POST",
      url: "/api/chats",
      headers: bearer(asha.token),
      payload: { emails: ["ravi@x.io"] },
    });
    expect(first.statusCode).toBe(201);
    expect(first.json()).toMatchObject({ kind: "direct", title: "ravi" });

    const again = await t.app.inject({
      method: "POST",
      url: "/api/chats",
      headers: bearer(asha.token),
      payload: { emails: ["RAVI@x.io"] },
    });
    expect(again.statusCode).toBe(200);
    expect(again.json().id).toBe(first.json().id);
  });

  it("lets you add someone who has never signed in; the chat waits for them", async () => {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha@x.io");
    const created = await t.app.inject({
      method: "POST",
      url: "/api/chats",
      headers: bearer(asha.token),
      payload: { emails: ["newbie@x.io", "ravi@x.io"], name: "Trip plan" },
    });
    expect(created.statusCode).toBe(201);
    const chat = created.json();
    expect(chat.kind).toBe("group");
    // Other people's emails are private: the invitee shows as a masked hint.
    const newbieMember = chat.members.find((m: { emailHint?: string }) => m.emailHint === "ne•••@x.io");
    expect(newbieMember.joined).toBe(false);
    expect(newbieMember.email).toBeUndefined();

    await t.app.inject({
      method: "POST",
      url: `/api/chats/${chat.id}/messages`,
      headers: bearer(asha.token),
      payload: { body: "Welcome!" },
    });

    const newbie = await signIn(t, "newbie@x.io");
    const list = await t.app.inject({ method: "GET", url: "/api/chats", headers: bearer(newbie.token) });
    expect(list.json()).toHaveLength(1);
    expect(list.json()[0]).toMatchObject({ title: "Trip plan", lastMessage: { body: "Welcome!" } });
  });

  it("requires a name for groups and someone other than yourself", async () => {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha@x.io");
    const noName = await t.app.inject({
      method: "POST",
      url: "/api/chats",
      headers: bearer(asha.token),
      payload: { emails: ["a@x.io", "b@x.io"] },
    });
    expect(noName.statusCode).toBe(400);
    const onlyMe = await t.app.inject({
      method: "POST",
      url: "/api/chats",
      headers: bearer(asha.token),
      payload: { emails: ["asha@x.io"] },
    });
    expect(onlyMe.statusCode).toBe(400);
  });

  it("sends and pages through messages, and hides chats from non-members", async () => {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha@x.io");
    const ravi = await signIn(t, "ravi@x.io");
    const outsider = await signIn(t, "eve@x.io");
    const chat = (
      await t.app.inject({ method: "POST", url: "/api/chats", headers: bearer(asha.token), payload: { emails: ["ravi@x.io"] } })
    ).json();

    for (let i = 1; i <= 5; i++) {
      const who = i % 2 ? asha : ravi;
      const res = await t.app.inject({
        method: "POST",
        url: `/api/chats/${chat.id}/messages`,
        headers: bearer(who.token),
        payload: { body: `message ${i}` },
      });
      expect(res.statusCode).toBe(201);
    }

    const latest = (
      await t.app.inject({ method: "GET", url: `/api/chats/${chat.id}/messages?limit=2`, headers: bearer(ravi.token) })
    ).json();
    expect(latest.map((m: { body: string }) => m.body)).toEqual(["message 4", "message 5"]);

    const older = (
      await t.app.inject({
        method: "GET",
        url: `/api/chats/${chat.id}/messages?limit=10&before=${latest[0].id}`,
        headers: bearer(ravi.token),
      })
    ).json();
    expect(older.map((m: { body: string }) => m.body)).toEqual(["message 1", "message 2", "message 3"]);

    const peek = await t.app.inject({ method: "GET", url: `/api/chats/${chat.id}/messages`, headers: bearer(outsider.token) });
    expect(peek.statusCode).toBe(404);
    const post = await t.app.inject({
      method: "POST",
      url: `/api/chats/${chat.id}/messages`,
      headers: bearer(outsider.token),
      payload: { body: "hi" },
    });
    expect(post.statusCode).toBe(404);
  });
});
