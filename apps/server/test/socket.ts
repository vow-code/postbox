import type { AddressInfo } from "node:net";
import type { ServerEvent } from "@postbox/shared";
import type { FastifyInstance } from "fastify";
import WebSocket from "ws";

const open: WebSocket[] = [];

/** Closes every socket the test opened (call in afterEach, before closing the app). */
export function closeSockets() {
  open.splice(0).forEach((s) => s.close());
}

export async function listen(app: FastifyInstance) {
  await app.listen({ port: 0, host: "127.0.0.1" });
  return (app.server.address() as AddressInfo).port;
}

/**
 * Opens a socket and collects events. `next(type)` waits for the next event of
 * that type; `none(type)` checks that none arrives within a short window.
 */
export function connect(port: number, token: string) {
  const ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: `postbox_session=${token}` } });
  open.push(ws);
  const events: ServerEvent[] = [];
  const waiters: Array<() => void> = [];
  ws.on("message", (data) => {
    events.push(JSON.parse(String(data)));
    waiters.splice(0).forEach((w) => w());
  });
  const next = <K extends ServerEvent["type"]>(type: K, timeoutMs = 2000) =>
    new Promise<Extract<ServerEvent, { type: K }>>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`timed out waiting for ${type}`)), timeoutMs);
      const check = () => {
        const i = events.findIndex((e) => e.type === type);
        if (i >= 0) {
          clearTimeout(timer);
          resolve(events.splice(i, 1)[0] as Extract<ServerEvent, { type: K }>);
        } else waiters.push(check);
      };
      check();
    });
  const none = async (type: ServerEvent["type"], windowMs = 300) => {
    await new Promise((r) => setTimeout(r, windowMs));
    return !events.some((e) => e.type === type);
  };
  const send = (data: unknown) => ws.send(typeof data === "string" ? data : JSON.stringify(data));
  const closed = () => new Promise<number>((resolve) => ws.on("close", (code) => resolve(code)));
  return { ws, next, none, send, closed };
}
