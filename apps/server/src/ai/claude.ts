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

  async complete(request: LlmRequest): Promise<LlmResult> {
    let response = await this.send(request);
    // With a JSON schema the API can stop with a schema failure; a fresh try usually works.
    if (response.stop_reason === "schema_enforcement_failed") response = await this.send(request);
    if (response.stop_reason === "schema_enforcement_failed" || response.stop_reason === "max_tokens") {
      throw new LlmUnavailable("The assistant's answer came back incomplete.");
    }
    if (response.stop_reason === "refusal") throw new LlmUnavailable("The assistant declined to help with this chat.");
    const text = response.content
      .flatMap((block) => (block.type === "text" ? [block.text] : []))
      .join("")
      .trim();
    if (!text) throw new LlmUnavailable("The assistant returned an empty answer.");
    return {
      text,
      model: response.model,
      inputTokens: response.usage.input_tokens,
      outputTokens: response.usage.output_tokens,
    };
  }

  private send({ system, prompt, maxTokens, jsonSchema }: LlmRequest) {
    return this.client.beta.messages.create({
      model: this.model,
      max_tokens: maxTokens,
      system,
      output_config: {
        effort: this.effort,
        ...(jsonSchema ? { format: { type: "json_schema" as const, schema: jsonSchema } } : {}),
      },
      // If a safety check declines the request, the API retries it on a
      // suitable fallback model inside the same call.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      messages: [{ role: "user", content: prompt }],
    });
  }
}
