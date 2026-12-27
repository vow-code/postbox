import { type Browser, type Page, expect } from "@playwright/test";

let counter = 0;
/** A short name nobody else in this run has. */
export function uniq(prefix: string) {
  return `${prefix}${Date.now().toString(36).slice(-4)}${(counter++).toString(36)}${Math.floor(Math.random() * 36 ** 2).toString(36)}`;
}

export interface Person {
  page: Page;
  username: string;
  email: string;
}

/** Signs a new person up through the real UI: email, code from the dev inbox, username. */
export async function signUp(page: Page, prefix = "user"): Promise<Person> {
  const username = uniq(prefix).slice(0, 20);
  const email = `${username}@example.test`;
  await page.goto("/");
  await page.getByLabel("Your email").fill(email);
  await page.getByRole("button", { name: "Email me a code" }).click();
  const res = await page.request.get("/api/dev/outbox");
  const mail = (await res.json()).find((m: { to: string }) => m.to === email);
  const code = mail.text.match(/\b(\d{6})\b/)[1];
  await page.getByLabel("6 digit code").fill(code);
  await page.getByRole("button", { name: "Sign in" }).click();
  await page.locator("#username").fill(username);
  await page.getByRole("button", { name: "Continue" }).click();
  await expect(page.getByRole("button", { name: "+ New chat" })).toBeVisible();
  return { page, username, email };
}

/** A person in their own browser context (their own cookies). */
export async function newPerson(browser: Browser, prefix: string, options: Parameters<Browser["newContext"]>[0] = {}) {
  const context = await browser.newContext(options);
  return signUp(await context.newPage(), prefix);
}

/** Calls the API as the signed-in person (same origin, their cookie). */
export async function api<T = unknown>(page: Page, method: string, path: string, body?: unknown): Promise<T> {
  return page.evaluate(
    async ([method, path, body]) => {
      const r = await fetch(path as string, {
        method: method as string,
        credentials: "same-origin",
        headers: body ? { "content-type": "application/json" } : {},
        body: body ? JSON.stringify(body) : undefined,
      });
      return r.status === 204 ? null : r.json();
    },
    [method, path, body] as const,
  ) as Promise<T>;
}

/** Starts a chat through the New chat screen. Two or more people make a group. */
export async function startChat(page: Page, people: string[], groupName?: string) {
  await page.getByRole("button", { name: "+ New chat" }).click();
  await page.locator("#people").fill(people.map((p) => `@${p}`).join(", "));
  if (groupName) {
    await page.locator("#group-name").fill(groupName);
    await page.getByRole("button", { name: "Create group" }).click();
  } else {
    await page.getByRole("button", { name: "Start chat" }).click();
  }
  await expect(page.locator(".chat > header h2")).toBeVisible();
}

export async function send(page: Page, text: string) {
  await page.getByPlaceholder(/Type a message|Add a caption/).fill(text);
  await page.getByRole("button", { name: "Send" }).click();
}

export const bubble = (page: Page, text: string) => page.locator(".bubble", { hasText: text });

/** The smallest valid PNG (1x1), for upload tests. */
export const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d4948445200000001000000010806000000" + "1f15c4890000000d49444154789c6300010000050001" + "0d0a2db40000000049454e44ae426082",
  "hex",
);
