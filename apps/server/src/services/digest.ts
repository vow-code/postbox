import type { Signer } from "../auth/signed.js";
import type { Mailer } from "../mail/mailer.js";
import { type DigestChat, digestEmail } from "../mail/templates.js";
import type { ConnectionRegistry } from "../realtime/registry.js";
import type { Message, Store, User } from "../store/types.js";

const HOUR = 60 * 60 * 1000;
const PERIOD = { hourly: HOUR, daily: 24 * HOUR } as const;
const MAX_MESSAGES = 200;
const CHATS_SHOWN = 5;
const LINES_PER_CHAT = 3;

export interface DigestOptions {
  appUrl: string;
  /** How long someone must have been away before they get an email. */
  awayMs: number;
  /** Builds a reply-by-email address for a chat, or nothing when replies are off (day 18). */
  replyAddress?: (userId: string, chatId: string) => string | undefined;
  log?: (msg: string, err?: unknown) => void;
  onSent?: () => void;
}

/**
 * Emails people about unread messages while they're away, batched so nobody
 * gets an email per message: at most one an hour (or a day), only about
 * messages they haven't read and that no earlier digest included, and never
 * while they have Postbox open anywhere.
 *
 * Safe with several servers: whichever server claims the user's digest in
 * the database first sends it; the others skip.
 */
export class DigestService {
  private timer?: NodeJS.Timeout;
  private running = false;

  constructor(
    private store: Store,
    private registry: ConnectionRegistry,
    private mailer: Mailer,
    private signer: Signer,
    private opts: DigestOptions,
  ) {}

  start(everyMs: number) {
    this.timer = setInterval(() => void this.runOnce().catch((err) => this.opts.log?.("digest run failed", err)), everyMs);
    this.timer.unref?.();
  }

  stop() {
    clearInterval(this.timer);
  }

  unsubscribeUrl(userId: string) {
    return `${this.opts.appUrl}/api/digest/unsubscribe?u=${encodeURIComponent(userId)}&s=${this.signer.sign("unsubscribe", userId)}`;
  }

  /** One pass over everyone who might be owed a digest. Returns how many were sent. */
  async runOnce(now = new Date()): Promise<number> {
    if (this.running) return 0; // a slow pass is still going
    this.running = true;
    let sent = 0;
    try {
      const candidates = await this.store.listDigestCandidates(new Date(now.getTime() - this.opts.awayMs), 500);
      const online = await this.registry.countMany(candidates.map((u) => u.id));
      for (const user of candidates) {
        const frequency = user.emailDigest;
        if (frequency === "off" || (online.get(user.id) ?? 0) > 0) continue;
        const notBefore = new Date(now.getTime() - PERIOD[frequency]);
        if (user.lastDigestAt && user.lastDigestAt >= notBefore) continue;
        try {
          if (await this.sendTo(user, frequency, now, notBefore)) {
            sent++;
            this.opts.onSent?.();
          }
        } catch (err) {
          this.opts.log?.(`digest for ${user.id} failed`, err);
        }
      }
    } finally {
      this.running = false;
    }
    return sent;
  }

  private async sendTo(user: User, frequency: "hourly" | "daily", now: Date, notBefore: Date) {
    const unread = await this.store.unreadForDigest(user.id, user.digestedUpTo, MAX_MESSAGES);
    if (unread.length === 0) return false;
    // Claim first, so two servers never both email the same person.
    if (!(await this.store.claimDigest(user.id, now, notBefore, unread.at(-1)!.id))) return false;
    // Messages deleted for everyone aren't mentioned (the cursor still moves past them).
    const visible = unread.filter((m) => !m.deletedAt);
    if (visible.length === 0) return false;

    const byChat = new Map<string, Message[]>();
    for (const m of visible) byChat.set(m.chatId, [...(byChat.get(m.chatId) ?? []), m]);
    const senderIds = [...new Set(visible.map((m) => m.senderId))];
    const senders = new Map((await this.store.findUsersByIds(senderIds)).map((u) => [u.id, u.displayName]));

    // Most recently active chats first.
    const ordered = [...byChat].sort((a, b) => (a[1].at(-1)!.id < b[1].at(-1)!.id ? 1 : -1)).slice(0, CHATS_SHOWN);
    const chats: DigestChat[] = [];
    for (const [chatId, msgs] of ordered) {
      const chat = await this.store.findChatById(chatId);
      const title = chat?.name ?? senders.get(msgs[0]!.senderId) ?? "A chat";
      const shown = msgs.slice(-LINES_PER_CHAT);
      chats.push({
        title,
        lines: shown.map((m) => (m.kind === "system" ? truncate(m.body) : `${senders.get(m.senderId) ?? "Someone"}: ${m.body ? truncate(m.body) : "sent a photo or file"}`)),
        more: msgs.length - shown.length,
        replyTo: this.opts.replyAddress?.(user.id, chatId),
      });
    }
    await this.mailer.send(
      digestEmail(user.email, user.displayName, visible.length, chats, { app: this.opts.appUrl, unsubscribe: this.unsubscribeUrl(user.id) }, frequency),
    );
    return true;
  }
}

function truncate(text: string, max = 140) {
  const oneLine = text.replace(/\s+/g, " ").trim();
  return oneLine.length > max ? `${oneLine.slice(0, max - 1)}…` : oneLine;
}
