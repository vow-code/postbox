import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";
import { bubble, newPerson, send, startChat } from "./helpers";

test("no accessibility violations on sign-in and in a chat, light and dark", async ({ browser, page }) => {
  await page.goto("/");
  await expect(page.getByLabel("Your email")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);

  for (const colorScheme of ["light", "dark"] as const) {
    const asha = await newPerson(browser, "asha", { colorScheme });
    const ravi = await newPerson(browser, "ravi");
    await startChat(asha.page, [ravi.username]);
    await send(asha.page, "Hello there");
    await expect(bubble(asha.page, "Hello there")).toBeVisible();
    const results = await new AxeBuilder({ page: asha.page }).analyze();
    expect(results.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(", ")}`)).toEqual([]);
  }
});

test("installable: manifest, icons and a service worker", async ({ page }) => {
  await page.goto("/");
  const manifest = await page.evaluate(async () => (await fetch((document.querySelector('link[rel="manifest"]') as HTMLLinkElement).href)).json());
  expect(manifest).toMatchObject({ name: "Postbox", display: "standalone", start_url: "/" });
  expect(manifest.icons.map((i: { sizes: string }) => i.sizes)).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  const state = await page.evaluate(async () => (await navigator.serviceWorker.ready).active?.state);
  expect(state).toBe("activated");
});

test("theme can be chosen in Profile and is remembered", async ({ browser }) => {
  const asha = await newPerson(browser, "asha");
  await asha.page.getByRole("button", { name: "Profile and settings" }).click();
  await asha.page.getByRole("button", { name: "Dark" }).click();
  await expect(asha.page.locator("html")).toHaveAttribute("data-theme", "dark");
  await asha.page.reload();
  await expect(asha.page.locator("html")).toHaveAttribute("data-theme", "dark");
});
