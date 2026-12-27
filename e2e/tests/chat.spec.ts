import { expect, test } from "@playwright/test";
import { PNG, api, bubble, newPerson, send, startChat } from "./helpers";

test("two people chat in real time, with typing and read ticks", async ({ browser }) => {
  const asha = await newPerson(browser, "asha");
  const ravi = await newPerson(browser, "ravi");

  await startChat(asha.page, [ravi.username]);
  await send(asha.page, "Dinner on Friday?");

  // Ravi sees the new chat and message without reloading.
  await ravi.page.locator(".chat-row", { hasText: asha.username }).click();
  await expect(bubble(ravi.page, "Dinner on Friday?")).toBeVisible();

  // Ravi reading it turns Asha's ticks blue.
  await expect(bubble(asha.page, "Dinner on Friday?").locator(".ticks.read")).toBeVisible();

  // Typing shows on the other side.
  await ravi.page.getByPlaceholder("Type a message").pressSequentially("Yes", { delay: 30 });
  await expect(asha.page.locator(".chat > header .sub")).toHaveText("typing…");
  await ravi.page.getByRole("button", { name: "Send" }).click();
  await expect(bubble(asha.page, "Yes")).toBeVisible();
});

test("groups: create, reply with a quote, react, rename", async ({ browser }) => {
  const asha = await newPerson(browser, "asha");
  const ravi = await newPerson(browser, "ravi");
  const zoe = await newPerson(browser, "zoe");

  await startChat(asha.page, [ravi.username, zoe.username], "Goa trip");
  await send(asha.page, "Flights booked for the 14th");

  await zoe.page.locator(".chat-row", { hasText: "Goa trip" }).click();
  // .first(): once replied to, the quote in the reply mentions it too.
  const msg = bubble(zoe.page, "Flights booked").first();
  await msg.hover();
  await msg.getByRole("button", { name: "Reply" }).click();
  await send(zoe.page, "Amazing!");
  await expect(bubble(asha.page, "Amazing!").locator(".quote")).toContainText("Flights booked");

  await msg.hover();
  await msg.getByRole("button", { name: "React" }).click();
  await zoe.page.getByRole("menuitem", { name: "🙏" }).click();
  await expect(bubble(asha.page, "Flights booked").first().locator(".reaction")).toHaveText(/🙏/);

  await asha.page.getByRole("button", { name: "Group info" }).click();
  await asha.page.getByLabel("Group name").fill("Goa trip 🌴");
  await asha.page.getByRole("button", { name: "Rename" }).click();
  await expect(ravi.page.locator(".chat-row", { hasText: "Goa trip 🌴" })).toBeVisible();
});

test("edit within 15 minutes and delete for everyone", async ({ browser }) => {
  const asha = await newPerson(browser, "asha");
  const ravi = await newPerson(browser, "ravi");
  await startChat(asha.page, [ravi.username]);
  await send(asha.page, "See you at 7");
  await ravi.page.locator(".chat-row").first().click();
  await expect(bubble(ravi.page, "See you at 7")).toBeVisible();

  const mine = bubble(asha.page, "See you at 7");
  await mine.hover();
  await mine.getByRole("button", { name: "Edit" }).click();
  await asha.page.getByPlaceholder("Type a message").fill("See you at 8");
  await asha.page.getByRole("button", { name: "Save" }).click();
  await expect(bubble(ravi.page, "See you at 8").locator(".meta")).toContainText("edited");

  asha.page.once("dialog", (d) => d.accept());
  const edited = bubble(asha.page, "See you at 8");
  await edited.hover();
  await edited.getByRole("button", { name: "Delete" }).click();
  await expect(ravi.page.locator(".bubble .deleted")).toHaveText("This message was deleted");
});

test("photos: attach, send with a caption, and the other person sees the image", async ({ browser }) => {
  const asha = await newPerson(browser, "asha");
  const ravi = await newPerson(browser, "ravi");
  await startChat(asha.page, [ravi.username]);

  await asha.page.locator('input[type="file"]').setInputFiles({ name: "dot.png", mimeType: "image/png", buffer: PNG });
  await expect(asha.page.locator(".pending-file.ready")).toHaveCount(1);
  await send(asha.page, "The venue");

  await ravi.page.locator(".chat-row").first().click();
  const img = bubble(ravi.page, "The venue").locator(".photo-grid img");
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.naturalWidth)).toBe(1);
});

test("search finds an older message and jumps to it", async ({ browser }) => {
  const asha = await newPerson(browser, "asha");
  const ravi = await newPerson(browser, "ravi");
  await startChat(asha.page, [ravi.username]);
  const chats = await api<{ id: string }[]>(asha.page, "GET", "/api/chats");
  const chatId = chats[0]!.id;
  await api(asha.page, "POST", `/api/chats/${chatId}/messages`, { body: "The zebra crossing by the café is closed" });
  for (let i = 1; i <= 60; i++) await api(asha.page, "POST", `/api/chats/${chatId}/messages`, { body: `filler ${i}` });

  await ravi.page.locator(".chat-row").first().click();
  await expect(bubble(ravi.page, "filler 60")).toBeVisible();
  await ravi.page.getByLabel("Search messages").fill("zeb caf");
  await expect(ravi.page.locator(".search-results mark")).toHaveText(["zebra", "café"]);
  await ravi.page.locator(".search-results li button").first().click();
  await expect(bubble(ravi.page, "zebra crossing")).toBeInViewport();
});

test("blocking stops messages both ways, and unblocking restores them", async ({ browser }) => {
  const asha = await newPerson(browser, "asha");
  const ravi = await newPerson(browser, "ravi");
  await startChat(asha.page, [ravi.username]);
  await send(asha.page, "hi");
  await ravi.page.locator(".chat-row").first().click();

  ravi.page.once("dialog", (d) => d.accept());
  await ravi.page.getByRole("button", { name: "More options" }).click();
  await ravi.page.getByRole("menuitem", { name: /^Block/ }).click();
  await expect(ravi.page.locator(".blocked-note")).toContainText("You blocked");
  await expect(asha.page.locator(".blocked-note")).toHaveText("You can't send messages in this chat.");

  await ravi.page.locator(".blocked-note").getByRole("button", { name: "Unblock" }).click();
  await expect(asha.page.getByPlaceholder("Type a message")).toBeVisible();
});
