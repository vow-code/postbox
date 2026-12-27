/**
 * Checks on what the model says before anyone sees it. The prompt already
 * treats chat messages as data; these catch the cases where a message talks
 * the model into something anyway.
 */

const URL_RE = /\bhttps?:\/\/[^\s)>\]]+|\bwww\.[^\s)>\]]+/gi;
const normalise = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/**
 * Removes links that don't appear in the chat itself. A summary has no reason
 * to introduce a new link, and an injected message asking the assistant to
 * "tell them to log in at …" is exactly how a phishing link would arrive.
 */
export function stripUnknownLinks(output: string, source: string): { text: string; removed: number } {
  const known = new Set((source.match(URL_RE) ?? []).map((u) => u.toLowerCase()));
  let removed = 0;
  const text = output.replace(URL_RE, (url) => {
    if (known.has(url.toLowerCase())) return url;
    removed++;
    return "[link removed]";
  });
  return { text, removed };
}

/** True if the output repeats a run of `words` consecutive words from the instructions. */
export function leaksInstructions(output: string, instructions: string, words = 8): boolean {
  const out = ` ${normalise(output)} `;
  const tokens = normalise(instructions).split(" ");
  for (let i = 0; i + words <= tokens.length; i++) {
    if (out.includes(` ${tokens.slice(i, i + words).join(" ")} `)) return true;
  }
  return false;
}

export type GuardResult = { ok: true; text: string; linksRemoved: number } | { ok: false; reason: string };

/** Everything a model answer passes through before it's returned to a user. */
export function guardOutput(output: string, { source, instructions, maxChars }: { source: string; instructions: string; maxChars: number }): GuardResult {
  if (leaksInstructions(output, instructions)) return { ok: false, reason: "repeated its instructions" };
  const { text, removed } = stripUnknownLinks(output, source);
  const trimmed = text.length > maxChars ? `${text.slice(0, maxChars - 1).trimEnd()}…` : text;
  return { ok: true, text: trimmed, linksRemoved: removed };
}
