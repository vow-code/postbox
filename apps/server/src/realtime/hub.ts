import type { ServerEvent } from "@postbox/shared";

/** The minimum a connection needs to support. A ws WebSocket fits. */
export interface Socket {
  send(data: string): void;
  readonly readyState: number;
}

const OPEN = 1;

/**
 * Tracks which users have live connections (a user can have several tabs)
 * and fans events out to them. Single process for day 1; Redis pub/sub
 * makes it work across instances later without changing callers.
 */
export class Hub {
  private sockets = new Map<string, Set<Socket>>();

  add(userId: string, socket: Socket) {
    let set = this.sockets.get(userId);
    if (!set) this.sockets.set(userId, (set = new Set()));
    set.add(socket);
  }

  remove(userId: string, socket: Socket) {
    const set = this.sockets.get(userId);
    if (!set) return;
    set.delete(socket);
    if (set.size === 0) this.sockets.delete(userId);
  }

  isOnline(userId: string) {
    return this.sockets.has(userId);
  }

  sendTo(userIds: Iterable<string>, event: ServerEvent) {
    const data = JSON.stringify(event);
    for (const userId of userIds) {
      for (const socket of this.sockets.get(userId) ?? []) {
        if (socket.readyState === OPEN) socket.send(data);
      }
    }
  }
}
