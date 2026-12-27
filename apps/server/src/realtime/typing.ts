import type { Store } from "../store/types.js";
import type { Hub } from "./hub.js";

/**
 * Relays "is typing" to the other members of a chat. Nothing is stored: the
 * event is fire-and-forget and the receiving client hides it after a few
 * seconds unless another one arrives. Each person gets at most one relay per
 * chat per `minGapMs`, so a script can't flood a chat through the socket.
 */
export class TypingRelay {
  private lastRelayed = new Map<string, number>();

  constructor(
    private store: Store,
    private hub: Hub,
    private minGapMs = 500,
    private now: () => number = Date.now,
  ) {}

  /** Returns false if the event was dropped (throttled, or not a member). */
  async typing(userId: string, chatId: string): Promise<boolean> {
    const key = `${userId}:${chatId}`;
    const t = this.now();
    const last = this.lastRelayed.get(key);
    if (last !== undefined && t - last < this.minGapMs) return false;
    this.lastRelayed.set(key, t);
    if (this.lastRelayed.size > 10_000) this.prune(t);

    const members = await this.store.listMemberIds(chatId);
    if (!members.includes(userId)) return false;
    // Nobody sees typing across a block (only two-person chats can be blocked).
    if (members.length === 2) {
      const other = members.find((id) => id !== userId)!;
      const b = await this.store.blocksBetween(userId, other);
      if (b.aBlockedB || b.bBlockedA) return false;
    }
    this.hub.sendTo(
      members.filter((id) => id !== userId),
      { type: "typing", chatId, userId },
    );
    return true;
  }

  private prune(t: number) {
    for (const [key, at] of this.lastRelayed) if (t - at >= this.minGapMs) this.lastRelayed.delete(key);
  }
}
