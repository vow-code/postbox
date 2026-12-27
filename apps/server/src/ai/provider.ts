/**
 * The one thing Postbox needs from a language model: text in, text out.
 * Keeping it this small means the rest of the app (and every test) never
 * touches an SDK, and swapping models is a config change.
 */
export interface LlmRequest {
  /** Instructions from Postbox itself. */
  system: string;
  /** The material to work on (chat messages); always treated as data. */
  prompt: string;
  maxTokens: number;
  /**
   * When set, the answer must be JSON matching this JSON Schema (the model is
   * constrained to it where the provider supports that). Callers still
   * validate the result.
   */
  jsonSchema?: Record<string, unknown>;
}

export interface LlmResult {
  text: string;
  /** Which model actually answered, for the UI and logs. */
  model: string;
  inputTokens?: number;
  outputTokens?: number;
}

export interface LlmProvider {
  readonly name: string;
  complete(request: LlmRequest): Promise<LlmResult>;
}

/** The model declined or returned nothing usable; shown to the user as a soft error. */
export class LlmUnavailable extends Error {}
