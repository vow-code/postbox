import { afterEach, describe, expect, it } from "vitest";
import { bearer, makeApp, signIn, storeKinds } from "./helpers.js";
import { closeSockets, connect, listen } from "./socket.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => {
  closeSockets();
  await t?.app.close();
});

async function setUp(kind: (typeof storeKinds)[number]) {
  t = await makeApp(kind);
  const asha = await signIn(t, "asha@x.io");
  const ravi = await signIn(t, "ravi@x.io");
  const zoe = await signIn(t, "zoe@x.io");
  const req = (token: string, method: string, url: string, payload?: object) =>
    t.app.inject({ method: method as "GET", url, headers: bearer(token), payload });
  const group = (await req(asha.token, "POST", "/api/chats", { emails: ["ravi@x.io"], name: "Trip" })).json();
  const history = async (token: string) => (await req(token, "GET", `/api/chats/${group.id}/messages`)).json();
  return { asha, ravi, zoe, req, group, history };
}

describe.each(storeKinds)("group admin (%s store)", (kind) => {
  it("makes the creator an admin, who can add people, with a system message", async () => {
    const { asha, zoe, req, group, history } = await setUp(kind);
    expect(group.admins).toEqual([asha.user.id]);
    const port = await listen(t.app);
    const zoeTab = connect(port, zoe.token);
    await zoeTab.next("hello");

    const res = await req(asha.token, "POST", `/api/chats/${group.id}/members`, { to: ["zoe@x.io"] });
    expect(res.statusCode).toBe(200);
    expect(res.json().members.map((m: { id: string }) => m.id)).toContain(zoe.user.id);
    expect((await zoeTab.next("chat.created")).chat.id).toBe(group.id); // it appears in Zoe's list
    const last = (await history(zoe.token)).at(-1);
    expect(last).toMatchObject({ kind: "system", body: "asha added zoe" });
  });

  it("only lets admins add, remove and rename", async () => {
    const { ravi, zoe, req, group } = await setUp(kind);
    expect((await req(ravi.token, "POST", `/api/chats/${group.id}/members`, { to: ["zoe@x.io"] })).statusCode).toBe(403);
    expect((await req(ravi.token, "PATCH", `/api/chats/${group.id}`, { name: "Mine now" })).statusCode).toBe(403);
    expect((await req(zoe.token, "PATCH", `/api/chats/${group.id}`, { name: "Not in it" })).statusCode).toBe(404);
  });

  it("removes someone: they're told, and can't read or post any more", async () => {
    const { asha, ravi, req, group, history } = await setUp(kind);
    const port = await listen(t.app);
    const raviTab = connect(port, ravi.token);
    await raviTab.next("hello");
    const res = await req(asha.token, "DELETE", `/api/chats/${group.id}/members/${ravi.user.id}`);
    expect(res.json().members.map((m: { id: string }) => m.id)).toEqual([asha.user.id]);
    expect((await raviTab.next("chat.removed")).chatId).toBe(group.id);
    expect((await req(ravi.token, "GET", `/api/chats/${group.id}/messages`)).statusCode).toBe(404);
    expect((await req(ravi.token, "POST", `/api/chats/${group.id}/messages`, { body: "still here?" })).statusCode).toBe(404);
    expect((await history(asha.token)).at(-1).body).toBe("asha removed ravi");
  });

  it("renames, and hands over admin when the last admin leaves", async () => {
    const { asha, ravi, req, group, history } = await setUp(kind);
    const renamed = (await req(asha.token, "PATCH", `/api/chats/${group.id}`, { name: "Goa trip" })).json();
    expect(renamed.title).toBe("Goa trip");
    expect((await history(ravi.token)).at(-1).body).toBe('asha renamed the group to "Goa trip"');

    expect((await req(asha.token, "POST", `/api/chats/${group.id}/leave`)).statusCode).toBe(204);
    const list = (await req(ravi.token, "GET", "/api/chats")).json();
    expect(list[0].admins).toEqual([ravi.user.id]);
    expect((await history(ravi.token)).at(-1).body).toBe("asha left");
    expect((await req(asha.token, "GET", "/api/chats")).json()).toEqual([]);
  });

  it("makes and unmakes admins, but never leaves a group without one", async () => {
    const { asha, ravi, req, group } = await setUp(kind);
    expect((await req(asha.token, "PUT", `/api/chats/${group.id}/members/${asha.user.id}/role`, { role: "member" })).statusCode).toBe(400);
    const made = (await req(asha.token, "PUT", `/api/chats/${group.id}/members/${ravi.user.id}/role`, { role: "admin" })).json();
    expect(made.admins.sort()).toEqual([asha.user.id, ravi.user.id].sort());
    expect((await req(ravi.token, "PUT", `/api/chats/${group.id}/members/${asha.user.id}/role`, { role: "member" })).json().admins).toEqual([ravi.user.id]);
  });

  it("refuses group actions on a direct chat", async () => {
    const { asha, req } = await setUp(kind);
    const direct = (await req(asha.token, "POST", "/api/chats", { emails: ["zoe@x.io"] })).json();
    expect((await req(asha.token, "POST", `/api/chats/${direct.id}/leave`)).statusCode).toBe(400);
  });
});
