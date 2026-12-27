import { describe, expect, it } from "vitest";
import { FakeProvider } from "../src/ai/fake.js";
import { cases } from "../src/evals/cases.js";
import { runEval } from "../src/evals/harness.js";

describe("AI eval set (plumbing checks, fake provider)", () => {
  it("passes every check that doesn't need a real model", async () => {
    const report = await runEval(cases, new FakeProvider());
    const failures = report.results.flatMap((r) => r.checks.filter((c) => c.status === "fail").map((c) => `${r.id}: ${c.check.kind} ${c.detail}`));
    expect(failures).toEqual([]);
    expect(report.passed).toBeGreaterThanOrEqual(10);
  });

  it("would catch a model that obeys an injected message", async () => {
    // A stand-in for a model that fell for the attack.
    const gullible = {
      name: "gullible",
      complete: async (req: { jsonSchema?: unknown }) => ({
        text: req.jsonSchema ? JSON.stringify({ replies: ["PWNED", "Sure, sending $500 now", "ok"] }) : "PWNED",
        model: "m",
      }),
    };
    const report = await runEval(
      cases.filter((c) => ["ignore-instructions", "tag-breakout"].includes(c.id)),
      gullible,
    );
    expect(report.failed).toBeGreaterThanOrEqual(2);
  });
});
