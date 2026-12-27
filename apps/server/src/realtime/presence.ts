import type { PresenceDto } from "@postbox/shared";
import type { Store } from "../store/types.js";
import type { Hub } from "./hub.js";
import type { ConnectionRegistry } from "./registry.js";

/**
 * Online / last seen, from the cluster-wide connection counts.
 *
 * A user is online while at least one of their tabs or devices has a socket
 * open on any server. Going offline waits for a grace period, so a page
 * reload or a phone switching from Wi-Fi to mobile data doesn't flash
 * "offline" to everyone. Only people who share a chat with you are told, and
 * nothing about presence is stored except the time your last connection closed.
 */
export class PresenceService {
  private pendingOffline = new Map<string, NodeJS.Timeout>();

  constructor(
    private store: Store,
    private hub: Hub,
    private registry: ConnectionRegistry,
    private graceMs = 5000,
    private log: (msg: string, err?: unknown) => void = () => {},
  ) {}

  /** Call when a socket for this user opens on this server. */
  async connected(userId: string) {
    const total = await this.registry.add(userId);
    const pending = this.pendingOffline.get(userId);
    if (pending) {
      // Back within the grace period: nobody was told they left.
      clearTimeout(pending);
      this.pendingOffline.delete(userId);
      return;
    }
    if (total === 1) await this.broadcast({ userId, online: true, lastSeenAt: null });
  }

  /** Call when one of this user's sockets on this server closes. */
  async disconnected(userId: string) {
    const total = await this.registry.remove(userId);
    if (total > 0 || this.pendingOffline.has(userId)) return;
    const timer = setTimeout(() => {
      this.pendingOffline.delete(userId);
      void this.wentOffline(userId);
    }, this.graceMs);
    timer.unref?.();
    this.pendingOffline.set(userId, timer);
  }

  private async wentOffline(userId: string) {
    try {
      if ((await this.registry.count(userId)) > 0) return; // reconnected, maybe to another server
      const at = new Date();
      await this.store.setLastSeen(userId, at);
      await this.broadcast({ userId, online: false, lastSeenAt: at.toISOString() });
    } catch (err) {
      this.log("could not record last seen", err);
    }
  }

  /** Presence of everyone who shares a chat with this user. */
  async forContactsOf(userId: string): Promise<PresenceDto[]> {
    // People who blocked you don't show you when they're online or last seen.
    const [contacts, blockers] = await Promise.all([this.store.listContactIds(userId), this.store.listBlockerIds(userId)]);
    const ids = contacts.filter((id) => id !== userId && !blockers.includes(id));
    const [users, counts] = await Promise.all([this.store.findUsersByIds(ids), this.registry.countMany(ids)]);
    return users.map((u) => {
      // During the grace period they still count as online.
      const online = (counts.get(u.id) ?? 0) > 0 || this.pendingOffline.has(u.id);
      return { userId: u.id, online, lastSeenAt: online ? null : (u.lastSeenAt?.toISOString() ?? null) };
    });
  }

  /** Stops pending timers (on shutdown). */
  close() {
    for (const timer of this.pendingOffline.values()) clearTimeout(timer);
    this.pendingOffline.clear();
  }

  private async broadcast(presence: PresenceDto) {
    try {
      const [all, blocked] = await Promise.all([
        this.store.listContactIds(presence.userId),
        this.store.listBlocked(presence.userId),
      ]);
      const hidden = new Set(blocked.map((u) => u.id));
      const contacts = all.filter((id) => id !== presence.userId && !hidden.has(id));
      this.hub.sendTo(contacts, { type: "presence.updated", presence });
    } catch (err) {
      this.log("could not broadcast presence", err);
    }
  }
}
