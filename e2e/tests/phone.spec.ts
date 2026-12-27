import { expect, test } from "@playwright/test";
import { bubble, newPerson, send, startChat } from "./helpers";

test("phone layout: one pane at a time, back button, tap a bubble for actions", async ({ browser }) => {
  const ravi = await newPerson(browser, "ravi");
  const asha = await newPerson(browser, "asha", { viewport: { width: 393, height: 851 }, isMobile: true, hasTouch: true });
  await startChat(asha.page, [ravi.username]);
  await expect(asha.page.locator(".sidebar")).toBeHidden();
  await send(asha.page, "Hello from my phone");

  const b = bubble(asha.page, "Hello from my phone");
  await expect(b.getByRole("button", { name: "Reply" })).toBeHidden();
  await b.tap();
  await expect(b.getByRole("button", { name: "Reply" })).toBeVisible();

  await asha.page.getByRole("button", { name: "Back to chats" }).tap();
  await expect(asha.page.locator(".chat-row", { hasText: ravi.username })).toBeVisible();
});
