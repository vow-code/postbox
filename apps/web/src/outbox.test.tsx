import type { MessageDto } from "@postbox/shared";
import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { mergeHistory, pendingMessage, reconcile, setStatus, applyUpdate, withReaction, withRetry } from "./outbox";

const saved = (id: string, clientId: string | null, body = "hi"): MessageDto => ({
  id,
  chatId: "c",
  senderId: "u",
  body,
  clientId,
  kind: "user",
  replyTo: null,
  reactions: [],
  editedAt: null,
  deleted: false,
  attachments: [],
  createdAt: "2026-01-01T00:00:00Z",
});

describe("outbox", () => {
  it("replaces the pending copy with the saved message, whichever arrives first", () => {
    const pending = pendingMessage("c", "u", "hi", "k1");
    // HTTP reply first, then the websocket echo
    let list = reconcile([pending], saved("m1", "k1"));
    list = reconcile(list, saved("m1", "k1"));
    expect(list).toEqual([saved("m1", "k1")]);
    // websocket echo first, then the HTTP reply
    let other = reconcile([pending], saved("m1", "k1"));
    other = reconcile(other, saved("m1", "k1"));
    expect(other).toHaveLength(1);
  });

  it("marks failures and merges history without duplicates", () => {
    const pending = setStatus([pendingMessage("c", "u", "hi", "k1")], "k1", "failed");
    expect(pending[0]!.status).toBe("failed");
    expect(mergeHistory([saved("m1", "k1")], pending)).toEqual([saved("m1", "k1")]);
    expect(mergeHistory([saved("m0", null)], pending)).toHaveLength(2);
  });

  it("retries network errors and server errors, but not client errors", async () => {
    let calls = 0;
    const flaky = () => (++calls < 3 ? Promise.reject(new TypeError("Failed to fetch")) : Promise.resolve("ok"));
    expect(await withRetry(flaky, [1, 1, 1])).toBe("ok");
    expect(calls).toBe(3);

    let bad = 0;
    await expect(
      withRetry(() => (bad++, Promise.reject(new ApiError(400, "Message is empty"))), [1, 1]),
    ).rejects.toThrow("Message is empty");
    expect(bad).toBe(1);

    let down = 0;
    await expect(withRetry(() => (down++, Promise.reject(new ApiError(503, "down"))), [1, 1])).rejects.toThrow();
    expect(down).toBe(3);
  });
});

describe("withReaction", () => {
  it("adds, moves and removes one person's reaction", () => {
    let r = withReaction([], "a", "👍");
    r = withReaction(r, "b", "👍");
    expect(r).toEqual([{ emoji: "👍", userIds: ["a", "b"] }]);
    r = withReaction(r, "a", "❤️");
    expect(r).toEqual([
      { emoji: "👍", userIds: ["b"] },
      { emoji: "❤️", userIds: ["a"] },
    ]);
    expect(withReaction(r, "b", null)).toEqual([{ emoji: "❤️", userIds: ["a"] }]);
  });
});

describe("applyUpdate", () => {
  it("replaces the edited message and refreshes quotes of it", () => {
    const original = saved("m1", null, "7pm");
    const reply = { ...saved("m2", null, "ok"), replyTo: { id: "m1", senderId: "u", body: "7pm", deleted: false } };
    const out = applyUpdate([original, reply], { ...original, body: "", deleted: true });
    expect(out[0]).toMatchObject({ id: "m1", deleted: true });
    expect(out[1]!.replyTo).toEqual({ id: "m1", senderId: "u", body: "", deleted: true });
  });
});
