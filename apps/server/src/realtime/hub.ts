import { randomUUID } from "node:crypto";
import type { ServerEvent } from "@postbox/shared";
import type { Bus, BusMessage } from "./bus.js";

/** The minimum a connection needs to support. A ws WebSocket fits. */
export interface Socket {
  send(data: string): void;
  close(code?: number, reason?: string): void;
  readonly readyState: number;
}

const OPEN = 1;

/**
 * Tracks the sockets open on this server and fans events out to them.
 *
 * With a bus (Redis pub/sub when REDIS_URL is set), every event is also
 * published, and each other server delivers it to the sockets it holds. So a
 * message sent through one server reaches people connected to another, and
 * callers never need to know how many servers there are.
 */
export class Hub {
  readonly instanceId = randomUUID();
  private sockets = new Map<string, Set<Socket>>();
  private sessionOf = new Map<Socket, string>();

  constructor(private bus?: Bus) {
    bus?.subscribe((msg) => {
      if (msg.origin === this.instanceId) return; // already handled locally
      this.apply(msg);
    });
  }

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

  /** Disconnects the sockets opened by these sessions, on every server (used when they sign out). */
  closeSessions(sessionIds: Iterable<string>) {
    this.dispatch({ kind: "close-sessions", sessionIds: [...sessionIds] });
  }

  /** Sockets this server holds for the user (not the whole cluster). */
  connectionCount(userId: string) {
    return this.sockets.get(userId)?.size ?? 0;
  }

  /** Whether this server holds a socket for the user. Presence asks the ConnectionRegistry instead. */
  isOnline(userId: string) {
    return this.sockets.has(userId);
  }

  sendTo(userIds: Iterable<string>, event: ServerEvent) {
    this.dispatch({ kind: "event", userIds: [...userIds], event });
  }

  private dispatch(
    body: { kind: "event"; userIds: string[]; event: ServerEvent } | { kind: "close-sessions"; sessionIds: string[] },
  ) {
    const msg: BusMessage = { ...body, origin: this.instanceId };
    this.apply(msg);
    this.bus?.publish(msg);
  }

  private apply(msg: BusMessage) {
    if (msg.kind === "event") {
      const data = JSON.stringify(msg.event);
      for (const userId of msg.userIds) {
        for (const socket of this.sockets.get(userId) ?? []) {
          if (socket.readyState === OPEN) socket.send(data);
        }
      }
    } else if (msg.kind === "close-sessions") {
      const ids = new Set(msg.sessionIds);
      for (const [socket, sessionId] of this.sessionOf) {
        if (ids.has(sessionId)) socket.close(4401, "signed out");
      }
    }
  }
}
