import { describe, expect, it } from "vitest";
import { codeMatches, generateCode, hashCode } from "../src/auth/codes.js";
import { RateLimiter } from "../src/auth/rate-limit.js";
import { newId } from "../src/ids.js";

describe("building blocks", () => {
  it("generates 6 digit codes and compares hashes", () => {
    for (let i = 0; i < 200; i++) expect(generateCode()).toMatch(/^\d{6}$/);
    const h = hashCode("a@x.io", "123456");
    expect(codeMatches(h, "a@x.io", "123456")).toBe(true);
    expect(codeMatches(h, "a@x.io", "123457")).toBe(false);
    expect(codeMatches(h, "b@x.io", "123456")).toBe(false);
  });

  it("makes ids that sort by creation time", () => {
    const ids = Array.from({ length: 500 }, () => newId("msg"));
    expect([...ids].sort()).toEqual(ids);
  });

  it("rate limiter resets after the window", () => {
    let now = 0;
    const rl = new RateLimiter(2, 1000, () => now);
    expect(rl.take("k")).toBe(true);
    expect(rl.take("k")).toBe(true);
    expect(rl.take("k")).toBe(false);
    now = 1001;
    expect(rl.take("k")).toBe(true);
  });
});
