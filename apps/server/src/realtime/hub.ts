import type { ServerEvent } from "@postbox/shared";

/** The minimum a connection needs to support. A ws WebSocket fits. */
export interface Socket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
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
  private sessionOf = new Map<Socket, string>();

  add(userId: string, socket: Socket, sessionId?: string) {
    let set = this.sockets.get(userId);
    if (!set) this.sockets.set(userId, (set = new Set()));
    set.add(socket);
    if (sessionId) this.sessionOf.set(socket, sessionId);
  }

  remove(userId: string, socket: Socket) {
    this.sessionOf.delete(socket);
    const set = this.sockets.get(userId);
    if (!set) return;
    set.delete(socket);
    if (set.size === 0) this.sockets.delete(userId);
  }

  /** Disconnects the sockets opened by these sessions (used when they sign out). */
  closeSessions(sessionIds: Iterable<string>) {
    const ids = new Set(sessionIds);
    for (const [socket, sessionId] of this.sessionOf) {
      if (ids.has(sessionId)) socket.close(4401, "signed out");
    }
  }

  connectionCount(userId: string) {
    return this.sockets.get(userId)?.size ?? 0;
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
