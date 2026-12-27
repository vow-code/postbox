import { RESERVED_USERNAMES, parseRecipient } from "@postbox/shared";
import { afterEach, describe, expect, it } from "vitest";
import { maskEmail } from "../src/services/auth.js";
import { cookie, makeApp, signIn, storeKinds } from "./helpers.js";

let t: Awaited<ReturnType<typeof makeApp>>;
afterEach(async () => t?.app.close());

const put = (token: string, username: string) =>
  t.app.inject({ method: "PUT", url: "/api/me/username", headers: cookie(token), payload: { username } });

describe.each(storeKinds)("usernames (%s store)", (kind) => {
  it("lets you claim a username once, case-insensitively, and replaces the email-based default name", async () => {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha.rao@x.io");
    const ravi = await signIn(t, "ravi@x.io");
    expect(asha.user.username).toBeNull();

    const mine = await put(asha.token, "@Asha_R");
    expect(mine.statusCode).toBe(200);
    expect(mine.json()).toMatchObject({ username: "asha_r", displayName: "asha_r", email: "asha.rao@x.io" });

    const taken = await put(ravi.token, "ASHA_R");
    expect(taken.statusCode).toBe(409);
    expect(taken.json().error).toMatch(/@asha_r is taken/);

    expect((await put(ravi.token, "ab")).statusCode).toBe(400);
    expect((await put(ravi.token, "admin")).statusCode).toBe(400);
    expect((await put(ravi.token, "no spaces")).statusCode).toBe(400);
  });

  it("keeps a custom display name when you pick a username", async () => {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha@x.io");
    await t.app.inject({ method: "PATCH", url: "/api/me", headers: cookie(asha.token), payload: { displayName: "Asha Rao" } });
    expect((await put(asha.token, "asha")).json().displayName).toBe("Asha Rao");
  });

  it("starts chats by @username, and nobody sees anyone else's email", async () => {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha@x.io");
    const ravi = await signIn(t, "ravi@x.io");
    await put(asha.token, "asha");
    await put(ravi.token, "ravi");

    const res = await t.app.inject({
      method: "POST",
      url: "/api/chats",
      headers: cookie(asha.token),
      payload: { to: ["@ravi"] },
    });
    expect(res.statusCode).toBe(201);
    const chat = res.json();
    expect(chat.title).toBe("ravi");
    const raviSeenByAsha = chat.members.find((m: { username: string }) => m.username === "ravi");
    expect(raviSeenByAsha.email).toBeUndefined();
    expect(raviSeenByAsha.emailHint).toBeUndefined();
    expect(JSON.stringify(chat)).not.toContain("ravi@x.io");

    const lookup = await t.app.inject({ method: "GET", url: "/api/users/ravi", headers: cookie(asha.token) });
    expect(lookup.json()).toMatchObject({ username: "ravi", displayName: "ravi" });
    expect(JSON.stringify(lookup.json())).not.toContain("@x.io");

    const missing = await t.app.inject({
      method: "POST",
      url: "/api/chats",
      headers: cookie(asha.token),
      payload: { to: ["@nobody_here"] },
    });
    expect(missing.statusCode).toBe(404);
    expect(missing.json().error).toBe("No one on Postbox is called @nobody_here.");
  });

  it("mixes @usernames and emails in one group, and dedupes the same person", async () => {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha@x.io");
    const ravi = await signIn(t, "ravi@x.io");
    await put(ravi.token, "ravi");
    const res = await t.app.inject({
      method: "POST",
      url: "/api/chats",
      headers: cookie(asha.token),
      payload: { to: ["@ravi", "ravi@x.io", "new.person@x.io", "@asha"].slice(0, 3), name: "Trip" },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json().members).toHaveLength(3); // asha, ravi (once), and the invitee
  });

  it("names the inviter by @username in invite emails", async () => {
    t = await makeApp(kind);
    const asha = await signIn(t, "asha@x.io");
    await put(asha.token, "asha");
    await t.app.inject({ method: "POST", url: "/api/chats", headers: cookie(asha.token), payload: { to: ["new@x.io"] } });
    const invite = t.mailer.list().find((m) => m.to === "new@x.io")!;
    expect(invite.text).toContain("(@asha)");
    expect(invite.text).not.toContain("asha@x.io");
  });
});

describe("username rules", () => {
  it("parses recipients", () => {
    expect(parseRecipient("@Ravi")).toEqual({ username: "ravi" });
    expect(parseRecipient("ravi_99")).toEqual({ username: "ravi_99" });
    expect(parseRecipient(" Ravi@Example.com ")).toEqual({ email: "ravi@example.com" });
    expect(parseRecipient("@a")).toHaveProperty("error");
    expect(parseRecipient("x@")).toHaveProperty("error");
    expect(RESERVED_USERNAMES.has("admin")).toBe(true);
  });

  it("masks emails", () => {
    expect(maskEmail("ravi.kumar@gmail.com")).toBe("ra•••@gmail.com");
  });
});
