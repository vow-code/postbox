import type { PresenceDto } from "@postbox/shared";
import type { Store } from "../store/types.js";
import type { Hub } from "./hub.js";

/**
 * Online / last seen, built on the hub's connection counts.
 *
 * A user is online while at least one of their tabs or devices has a socket
 * open. Going offline waits for a grace period, so a page reload or a phone
 * switching from Wi-Fi to mobile data doesn't flash "offline" to everyone.
 * Only people who share a chat with you are told, and nothing about presence
 * is stored except the time your last connection closed.
 */
export class PresenceService {
  private pendingOffline = new Map<string, NodeJS.Timeout>();

  constructor(
    private store: Store,
    private hub: Hub,
    private graceMs = 5000,
    private log: (msg: string, err?: unknown) => void = () => {},
  ) {}

  /** Call after the hub has added the socket. */
  connected(userId: string) {
    const pending = this.pendingOffline.get(userId);
    if (pending) {
      // Back within the grace period: nobody was told they left.
      clearTimeout(pending);
      this.pendingOffline.delete(userId);
      return;
    }
    if (this.hub.connectionCount(userId) === 1) void this.broadcast({ userId, online: true, lastSeenAt: null });
  }

  /** Call after the hub has removed the socket. */
  disconnected(userId: string) {
    if (this.hub.isOnline(userId) || this.pendingOffline.has(userId)) return;
    const timer = setTimeout(() => {
      this.pendingOffline.delete(userId);
      if (this.hub.isOnline(userId)) return;
      const at = new Date();
      void this.store
        .setLastSeen(userId, at)
        .then(() => this.broadcast({ userId, online: false, lastSeenAt: at.toISOString() }))
        .catch((err) => this.log("could not record last seen", err));
    }, this.graceMs);
    timer.unref?.();
    this.pendingOffline.set(userId, timer);
  }

  /** Presence of everyone who shares a chat with this user. */
  async forContactsOf(userId: string): Promise<PresenceDto[]> {
    const ids = (await this.store.listContactIds(userId)).filter((id) => id !== userId);
    const users = await this.store.findUsersByIds(ids);
    return users.map((u) => this.describe(u.id, u.lastSeenAt));
  }

  describe(userId: string, lastSeenAt: Date | null): PresenceDto {
    // During the grace period they still count as online.
    const online = this.hub.isOnline(userId) || this.pendingOffline.has(userId);
    return { userId, online, lastSeenAt: online ? null : (lastSeenAt?.toISOString() ?? null) };
  }

  /** Stops pending timers (on shutdown). */
  close() {
    for (const timer of this.pendingOffline.values()) clearTimeout(timer);
    this.pendingOffline.clear();
  }

  private async broadcast(presence: PresenceDto) {
    try {
      const contacts = (await this.store.listContactIds(presence.userId)).filter((id) => id !== presence.userId);
      this.hub.sendTo(contacts, { type: "presence.updated", presence });
    } catch (err) {
      this.log("could not broadcast presence", err);
    }
  }
}
