import Anthropic from "@anthropic-ai/sdk";
import { type LlmProvider, type LlmRequest, type LlmResult, LlmUnavailable } from "./provider.js";

/**
 * Claude via the official SDK. The SDK already retries rate limits and
 * network errors, so there is no retry loop here.
 */
export class ClaudeProvider implements LlmProvider {
  readonly name = "claude";
  private client: Anthropic;

  constructor(
    apiKey: string,
    private model: string,
    private effort: "low" | "medium" | "high" | "xhigh" | "max",
    /** Tests pass a fake `fetch` here; nothing else needs it. */
    clientOptions: ConstructorParameters<typeof Anthropic>[0] = {},
  ) {
    this.client = new Anthropic({ apiKey, timeout: 60_000, ...clientOptions });
  }

  async complete({ system, prompt, maxTokens }: LlmRequest): Promise<LlmResult> {
    const response = await this.client.beta.messages.create({
      model: this.model,
      max_tokens: maxTokens,
      system,
      output_config: { effort: this.effort },
      // If a safety check declines the request, the API retries it on a
      // suitable fallback model inside the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content: prompt }],
    });
    if (response.stop_reason === "refusal") throw new LlmUnavailable("The assistant declined to summarise this chat.");
    const text = response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
    if (!text) throw new LlmUnavailable("The assistant returned an empty summary.");
    return {
      text,
      model: response.model,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  }
}
