import type { OutboxEntry, ServerEvent } from "@postbox/shared";
import { Redis } from "ioredis";

/** What servers tell each other. `origin` is the sending server's instance id. */
export type BusMessage =
  | { origin: string; kind: "event"; userIds: string[]; event: ServerEvent }
  | { origin: string; kind: "close-sessions"; sessionIds: string[] }
  /** Demo mode only: an email the console mailer "sent", so every server's dev outbox shows it. */
  | { origin: string; kind: "outbox"; entry: OutboxEntry };

/** Fan-out between server instances. One process needs none. */
export interface Bus {
  publish(msg: BusMessage): void;
  subscribe(handler: (msg: BusMessage) => void): void;
  close(): Promise<void>;
}

const CHANNEL = "postbox:bus";

/**
 * Redis pub/sub. Publishing is fire-and-forget: a server that misses an
 * event (a blip in its Redis connection) is covered by the client's catch-up
 * on reconnect, the same path as a phone that lost signal.
 */
export class RedisBus implements Bus {
  private pub: Redis;
  private sub: Redis;
  private handlers: Array<(msg: BusMessage) => void> = [];

  constructor(url: string, private log: (msg: string, err?: unknown) => void = () => {}) {
    this.pub = new Redis(url, { lazyConnect: false, maxRetriesPerRequest: 3 });
    this.sub = new Redis(url, { lazyConnect: false });
    for (const conn of [this.pub, this.sub]) conn.on("error", (err) => this.log("redis connection error", err));
    this.sub.on("message", (_channel, data) => {
      let msg: BusMessage;
      try {
        msg = JSON.parse(data);
      } catch {
        return;
      }
      for (const h of this.handlers) h(msg);
    });
  }

  /** Resolves once the subscription is live, so nothing published after it is missed. */
  async ready() {
    await this.sub.subscribe(CHANNEL);
  }

  publish(msg: BusMessage) {
    this.pub.publish(CHANNEL, JSON.stringify(msg)).catch((err) => this.log("redis publish failed", err));
  }

  subscribe(handler: (msg: BusMessage) => void) {
    this.handlers.push(handler);
  }

  async close() {
    await Promise.allSettled([this.sub.quit(), this.pub.quit()]);
  }
}
