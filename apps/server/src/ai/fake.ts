import type { LlmProvider, LlmRequest, LlmResult } from "./provider.js";

/**
 * A stand-in that needs no network or key: it counts who said what in the
 * transcript and quotes the latest line. Deterministic, so tests can assert
 * on it, and honest about what it is in the UI.
 */
export class FakeProvider implements LlmProvider {
  readonly name = "fake";
  /** Every request it received, for tests. */
  readonly requests: LlmRequest[] = [];

  async complete(request: LlmRequest): Promise<LlmResult> {
    this.requests.push(request);
    const lines = [...request.prompt.matchAll(/^\[[^\]]*\] ([^:]+): (.*)$/gm)].map((m) => ({ who: m[1]!, text: m[2]! }));
    const counts = new Map<string, number>();
    for (const l of lines) counts.set(l.who, (counts.get(l.who) ?? 0) + 1);
    const people = [...counts].map(([who, n]) => `${who} (${n})`).join(", ");
    const last = lines.at(-1);
    const text = last
      ? `${lines.length} message${lines.length === 1 ? "" : "s"} from ${people}. Latest, from ${last.who}: "${last.text.slice(0, 80)}"`
      : "Nothing new.";
    return { text, model: "fake" };
  }
}
