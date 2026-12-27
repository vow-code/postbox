import type { Message, Store, User } from "../store/types.js";

/** Keeps message text from closing a <tag> block early (prompt injection). */
export const neutralise = (s: string) => s.replace(/</g, "‹").replace(/>/g, "›");

/**
 * Turns chat messages into "[14:05] Ravi: text" lines inside <messages>, with
 * the reader named, keeping the newest lines when over `maxChars`. Everything
 * people wrote passes through `neutralise`.
 */
export async function buildTranscript(
  store: Store,
  me: User,
  chatName: string | null,
  messages: Message[],
  maxChars: number,
): Promise<string> {
  const senders = await store.findUsersByIds([...new Set(messages.map((m) => m.senderId))]);
  const nameOf = new Map(senders.map((u) => [u.id, u.id === me.id ? `${u.displayName} (the reader)` : u.displayName]));
  const lines: string[] = [];
  let size = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]!;
    if (m.deletedAt) continue; // deleted for everyone: not shown to the AI either
    const time = m.createdAt.toISOString().slice(11, 16);
    const line =
      m.kind === "system"
        ? `[${time}] (group event) ${neutralise(m.body)}`
        : `[${time}] ${neutralise(nameOf.get(m.senderId) ?? "Someone")}: ${m.body ? neutralise(m.body).replace(/\n/g, " ") : "(sent a photo or file)"}`;
    if (size + line.length > maxChars) break;
    size += line.length + 1;
    lines.push(line);
  }
  lines.reverse();
  const title = chatName ? `<chat>${neutralise(chatName)}</chat>\n` : "";
  return `${title}<reader>${neutralise(me.displayName)}</reader>\n<messages>\n${lines.join("\n")}\n</messages>`;
}
