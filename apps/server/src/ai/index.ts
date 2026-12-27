import type { Config } from "../config.js";
import { ClaudeProvider } from "./claude.js";
import { FakeProvider } from "./fake.js";
import type { LlmProvider } from "./provider.js";

/** Picks the summary writer from config; null means the feature is off. */
export function createLlm(config: Config): LlmProvider | null {
  const choice =
    config.AI_PROVIDER ?? (config.ANTHROPIC_API_KEY ? "claude" : config.NODE_ENV === "production" ? "off" : "fake");
  if (choice === "off") return null;
  if (choice === "fake") return new FakeProvider();
  return new ClaudeProvider(config.ANTHROPIC_API_KEY!, config.AI_MODEL, config.AI_EFFORT);
}
