import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { App } from "./App";

/**
 * Renders the real React app against the real API (started by test-server.ts),
 * the way two people would use it in two browsers.
 */
const BASE = "http://127.0.0.1:3517";
const realFetch = globalThis.fetch;
beforeAll(() => {
  globalThis.fetch = (input, init) => realFetch(new URL(String(input), BASE), init);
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
  localStorage.clear();
});

const json = (token?: string) => ({
  "content-type": "application/json",
  ...(token ? { authorization: `Bearer ${token}` } : {}),
});

async function signIn(email: string): Promise<string> {
  await fetch("/api/auth/request-code", { method: "POST", headers: json(), body: JSON.stringify({ email }) });
  const outbox: Array<{ to: string; text: string }> = await (await fetch("/api/dev/outbox")).json();
  const code = outbox.find((m) => m.to === email)!.text.match(/\d{6}/)![0];
  const res = await fetch("/api/auth/verify", { method: "POST", headers: json(), body: JSON.stringify({ email, code }) });
  return (await res.json()).token;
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

    // Ravi signs in for the first time, in "the second browser".
    localStorage.setItem("postbox.token", await signIn(ravi));
    render(<App />);
    fireEvent.click(await screen.findByRole("button", { name: new RegExp(`asha-${tag}`) }));

    // The chat opens with its history and a composer, instead of a blank page.
    expect(await screen.findByRole("heading", { name: `asha-${tag}` })).toBeTruthy();
    await waitFor(() => expect(screen.getAllByText("Hi Ravi").length).toBeGreaterThan(1));
    expect(screen.getByPlaceholderText("Type a message")).toBeTruthy();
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
