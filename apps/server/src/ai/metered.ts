import type { LlmProvider, LlmRequest, LlmResult } from "./provider.js";

/** The server-wide daily allowance is used up. */
export class LlmBudgetExceeded extends Error {}

/**
 * Wraps a provider with a server-wide daily cap on requests and logs each
 * call's size and time, so a public demo can't run up an unbounded bill
 * whatever the per-person limits say. Resets at midnight UTC.
 */
export class MeteredProvider implements LlmProvider {
  private day = "";
  private used = 0;
  readonly totals = { requests: 0, inputTokens: 0, outputTokens: 0 };

  constructor(
    private inner: LlmProvider,
    private dailyLimit: number,
    private log: (msg: string) => void = () => {},
    private now: () => Date = () => new Date(),
    private count: (outcome: "ok" | "error" | "over_budget") => void = () => {},
  ) {}

  get name() {
    return this.inner.name;
  }

  async complete(request: LlmRequest): Promise<LlmResult> {
    const today = this.now().toISOString().slice(0, 10);
    if (today !== this.day) {
      this.day = today;
      this.used = 0;
    }
    if (this.used >= this.dailyLimit) {
      this.count("over_budget");
      throw new LlmBudgetExceeded("The AI features have hit today's limit on this server.");
    }
    this.used++;
    const started = Date.now();
    let result: LlmResult;
    try {
      result = await this.inner.complete(request);
    } catch (err) {
      this.count("error");
      throw err;
    }
    this.count("ok");
    this.totals.requests++;
    this.totals.inputTokens += result.inputTokens ?? 0;
    this.totals.outputTokens += result.outputTokens ?? 0;
    this.log(
      `ai: ${result.model} in=${result.inputTokens ?? "?"} out=${result.outputTokens ?? "?"} ${Date.now() - started}ms (${this.used}/${this.dailyLimit} today)`,
    );
    return result;
  }
}
