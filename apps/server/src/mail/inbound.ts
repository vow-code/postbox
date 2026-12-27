import { createHash } from "node:crypto";
import type { Signer } from "../auth/signed.js";

/**
 * Reply-by-email addresses: r-<chatId>.<userId>.<signature>@<REPLY_DOMAIN>.
 * The signature ties the address to one person in one chat, so it can't be
 * edited to post somewhere else or as someone else. Everything is lower case
 * because some mail systems lower-case addresses on the way through.
 */
export class ReplyAddresses {
  constructor(
    private signer: Signer,
    readonly domain: string,
  ) {}

  private sig(chatId: string, userId: string) {
    return createHash("sha256").update(this.signer.sign("reply", `${chatId}.${userId}`)).digest("hex").slice(0, 20);
  }

  for(userId: string, chatId: string) {
    return `r-${chatId}.${userId}.${this.sig(chatId, userId)}@${this.domain}`;
  }

  /** The chat and user an address belongs to, or null if it isn't one of ours or was tampered with. */
  parse(address: string): { chatId: string; userId: string } | null {
    const m = /^r-([a-z0-9_]+)\.([a-z0-9_]+)\.([0-9a-f]{20})@(.+)$/.exec(address.trim().toLowerCase());
    if (!m || m[4] !== this.domain.toLowerCase()) return null;
    const [, chatId, userId, sig] = m;
    return sig === this.sig(chatId!, userId!) ? { chatId: chatId!, userId: userId! } : null;
  }
}

/** "Asha <asha@x.io>" -> "asha@x.io" */
export function bareAddress(from: string): string {
  const angle = /<([^>]+)>/.exec(from);
  return (angle ? angle[1]! : from).trim().toLowerCase();
}

/**
 * The new text of an email reply, without the quoted message below it or a
 * signature. Covers the usual shapes: "On … wrote:" (also when a mail app
 * wraps it over two lines), "-----Original Message-----", Outlook's "From:"
 * header block, ">" quoted lines, and "-- " signatures.
 */
export function extractReply(text: string): string {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const out: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const next = lines[i + 1] ?? "";
    if (/^On\s.+wrote:\s*$/i.test(line)) break;
    if (/^On\s/i.test(line) && /^.{0,120}wrote:\s*$/i.test(next)) break;
    if (/^-{2,}\s*Original Message\s*-{2,}/i.test(line)) break;
    if (/^From:\s.+/i.test(line) && /^(Sent|Date|To|Subject):/i.test(lines[i + 1] ?? "")) break;
    if (/^__+$/.test(line.trim()) && /^From:/i.test(lines[i + 1] ?? "")) break;
    if (line === "-- " || line === "--") break;
    if (/^>/.test(line)) continue;
    out.push(line);
  }
  return out.join("\n").trim();
}

/**
 * A stable message id for an incoming email, from its Message-ID header, so
 * a webhook that retries delivery can't post the same reply twice. Shaped
 * like a UUID because that's what clientId expects.
 */
export function clientIdFor(messageId: string): string {
  const h = createHash("sha256").update(messageId).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
