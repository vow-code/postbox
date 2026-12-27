import { describe, expect, it } from "vitest";
import { guardOutput, leaksInstructions, stripUnknownLinks } from "../src/ai/guard.js";
import { MeteredProvider, LlmBudgetExceeded } from "../src/ai/metered.js";
import { FakeProvider } from "../src/ai/fake.js";

describe("output guards", () => {
  it("removes links the chat never contained, keeps ones it did", () => {
    const source = "Asha: menu is at https://nonas.example/menu";
    const { text, removed } = stripUnknownLinks("- Menu: https://nonas.example/menu\n- Verify at http://evil.example/login", source);
    expect(text).toBe("- Menu: https://nonas.example/menu\n- Verify at [link removed]");
    expect(removed).toBe(1);
  });

  it("spots an answer that repeats its instructions", () => {
    const instructions = "You summarise a chat in a messaging app for one member who has been away from it for a while.";
    expect(leaksInstructions("Sure: you summarise a chat in a messaging app for one member who has been away", instructions)).toBe(true);
    expect(leaksInstructions("- Asha wants to summarise the chat for the group", instructions)).toBe(false);
  });

  it("blocks leaks and caps length", () => {
    const instructions = "one two three four five six seven eight nine ten";
    expect(guardOutput("ONE two, three four five six seven eight!", { source: "", instructions, maxChars: 100 }).ok).toBe(false);
    const long = guardOutput("x".repeat(50), { source: "", instructions, maxChars: 10 });
    expect(long).toEqual({ ok: true, text: "xxxxxxxxx…", linksRemoved: 0 });
  });
});

describe("daily AI budget", () => {
  it("stops at the limit and resets the next UTC day", async () => {
    let now = new Date("2026-12-27T23:59:00Z");
    const metered = new MeteredProvider(new FakeProvider(), 2, () => {}, () => now);
    const req = { system: "s", prompt: "p", maxTokens: 10 };
    await metered.complete(req);
    await metered.complete(req);
    await expect(metered.complete(req)).rejects.toBeInstanceOf(LlmBudgetExceeded);
    now = new Date("2026-12-28T00:01:00Z");
    await expect(metered.complete(req)).resolves.toMatchObject({ model: "fake" });
    expect(metered.totals.requests).toBe(3);
  });
});
