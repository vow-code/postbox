import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { App } from "./App";

/**
 * Renders the real React app against the real API (started by test-server.ts),
 * the way two people would use it in two browsers.
 */
const BASE = "http://127.0.0.1:3517";
const realFetch = globalThis.fetch;
/** Plays the browser's part: holds the session cookie and sends it back. */
let sessionCookie: string | null = null;
/** How many upcoming message sends should fail as if the network dropped. */
let dropSends = 0;
beforeAll(() => {
  globalThis.fetch = async (input, init) => {
    if (dropSends > 0 && init?.method === "POST" && String(input).endsWith("/messages")) {
      dropSends--;
      // The request reaches the server, but the reply is lost: the worst case for duplicates.
      await realFetch(new URL(String(input), BASE), { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), cookie: `postbox_session=${sessionCookie}` } });
      throw new TypeError("Failed to fetch");
    }
    const headers = new Headers(init?.headers);
    if (sessionCookie && !headers.has("cookie")) headers.set("cookie", `postbox_session=${sessionCookie}`);
    const res = await realFetch(new URL(String(input), BASE), { ...init, headers });
    const set = res.headers.get("set-cookie");
    const match = set && /postbox_session=([^;]*)/.exec(set);
    if (match) sessionCookie = match[1] || null;
    return res;
  };
  // jsdom has no layout engine and its own event classes, so stub the two
  // browser features it can't provide. Realtime delivery is covered by the server tests.
  // Current Chrome returns a Promise from scrollIntoView; returning one from an
  // effect crashed the chat view (the blank page bug), so the stub does the same.
  Element.prototype.scrollIntoView = (() => Promise.resolve()) as unknown as Element["scrollIntoView"];
  globalThis.WebSocket = class {
    readyState = 0;
    onopen = null;
    onmessage = null;
    onclose = null;
    close() {}
    send() {}
  } as unknown as typeof WebSocket;
});
afterAll(() => {
  globalThis.fetch = realFetch;
});
afterEach(() => {
  cleanup();
  sessionCookie = null;
});

const json = (token?: string) => ({
  "content-type": "application/json",
  ...(token ? { cookie: `postbox_session=${token}` } : {}),
});

/** Signs in and returns the session token, without keeping it as "the browser's" cookie. */
async function signIn(email: string): Promise<string> {
  await fetch("/api/auth/request-code", { method: "POST", headers: json(), body: JSON.stringify({ email }) });
  const outbox: Array<{ to: string; text: string }> = await (await fetch("/api/dev/outbox")).json();
  const code = outbox.find((m) => m.to === email)!.text.match(/\d{6}/)![0];
  const res = await fetch("/api/auth/verify", { method: "POST", headers: json(), body: JSON.stringify({ email, code }) });
  const token = /postbox_session=([^;]+)/.exec(res.headers.get("set-cookie") ?? "")![1]!;
  sessionCookie = null;
  return token;
}

describe("two people chatting", () => {
  it("lets someone who was invited before joining open the chat", async () => {
    const tag = Date.now().toString(36);
    const asha = `asha-${tag}@x.io`;
    const ravi = `ravi-${tag}@x.io`;
    const ashaToken = await signIn(asha);
    const chat = await (
      await fetch("/api/chats", { method: "POST", headers: json(ashaToken), body: JSON.stringify({ emails: [ravi] }) })
    ).json();
    await fetch(`/api/chats/${chat.id}/messages`, {
      method: "POST",
      headers: json(ashaToken),
      body: JSON.stringify({ body: "Hi Ravi" }),
    });

    // Ravi signs in for the first time, in "the second browser", and picks a username first.
    sessionCookie = await signIn(ravi);
    render(<App />);
    const picker = await screen.findByLabelText("Username");
    expect((picker as HTMLInputElement).value).toBe(`ravi-${tag}`.replace(/[^a-z0-9_]/g, "_"));
    fireEvent.change(picker, { target: { value: `ravi_${tag}` } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`asha-${tag}`) }));

    // The chat opens with its history and a composer, instead of a blank page.
    expect(await screen.findByRole("heading", { name: `asha-${tag}` })).toBeTruthy();
    // Asha has no username yet, so Ravi sees a masked email, never the real one.
    expect(screen.getByText(new RegExp(`as•••@x.io`))).toBeTruthy();
    expect(document.body.textContent).not.toContain(asha);
    await waitFor(() => expect(screen.getAllByText("Hi Ravi").length).toBeGreaterThan(1));
    expect(screen.getByPlaceholderText("Type a message")).toBeTruthy();
  });
});

describe("catch me up", () => {
  it("offers a summary when you open a chat with several new messages", async () => {
    const tag = `c${Date.now().toString(36)}`;
    const ashaToken = await signIn(`asha-${tag}@x.io`);
    const chat = await (
      await fetch("/api/chats", { method: "POST", headers: json(ashaToken), body: JSON.stringify({ emails: [`ravi-${tag}@x.io`] }) })
    ).json();
    for (const body of ["Dinner Friday?", "8pm at Nona's", "Can you book it?"]) {
      await fetch(`/api/chats/${chat.id}/messages`, { method: "POST", headers: json(ashaToken), body: JSON.stringify({ body }) });
    }

    sessionCookie = await signIn(`ravi-${tag}@x.io`);
    render(<App />);
    fireEvent.change(await screen.findByLabelText("Username"), { target: { value: `ravi_${tag}` } });
    fireEvent.click(screen.getByRole("button", { name: "Continue" }));
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`asha-${tag}`) }));

    expect(await screen.findByText("3 new messages")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Catch me up" }));
    // The test server has no AI key, so the offline stand-in answers, and says so.
    expect(await screen.findByText(/3 messages from asha-/)).toBeTruthy();
    expect(screen.getByText("Sample summary (no AI key on this server)")).toBeTruthy();
    expect(screen.queryByText("3 new messages")).toBeNull();

    // Suggested replies fill the message box; nothing is sent until Send is pressed.
    fireEvent.click(screen.getByRole("button", { name: "✨ Suggest replies" }));
    const chip = await screen.findByRole("button", { name: /Sounds good: "Can you book it\?"/ });
    fireEvent.click(chip);
    expect((screen.getByPlaceholderText("Type a message") as HTMLInputElement).value).toBe('Sounds good: "Can you book it?"');
    const history = await (await fetch(`/api/chats/${chat.id}/messages`, { headers: json(ashaToken) })).json();
    expect(history).toHaveLength(3);
  });
});

describe("error boundary", () => {
  it("shows the error instead of a blank page", async () => {
    const { ErrorBoundary } = await import("./components/ErrorBoundary");
    const Boom = () => {
      throw new Error("kaboom");
    };
    const quiet = console.error;
    console.error = () => {};
    render(
      <ErrorBoundary title="This chat couldn't be shown">
        <Boom />
      </ErrorBoundary>,
    );
    console.error = quiet;
    expect(screen.getByRole("alert").textContent).toContain("Error: kaboom");
    expect(screen.getByText("This chat couldn't be shown")).toBeTruthy();
  });
});
