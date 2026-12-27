import { ClientEvent } from "@postbox/shared";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";

/** Open sockets one account may hold on one server. */
const MAX_SOCKETS_PER_USER = 20;
/** Largest client frame we bother parsing; real ones are under 100 bytes. */
const MAX_FRAME = 1024;

/**
 * GET /ws  Upgrades to a websocket that pushes ServerEvents. The browser sends
 * the session cookie with the upgrade, so no token goes in the URL (where it
 * could end up in logs). Messages are sent over plain HTTP; the socket carries
 * events down and short-lived signals (typing) up.
 */
export async function realtimeRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/ws", { websocket: true }, async (socket, req) => {
    const auth = await ctx.authenticate(req);
    if (!auth) {
      socket.close(4401, "unauthorized");
      return;
    }
    const userId = auth.user.id;
    // Tabs and devices are fine; hundreds of sockets from one account aren't.
    if (ctx.hub.connectionCount(userId) >= MAX_SOCKETS_PER_USER) {
      socket.close(4429, "too many connections");
      return;
    }
    ctx.hub.add(userId, socket, auth.session.id);
    ctx.metrics.sockets.inc();
    // Presence updates are queued per socket so a quick open-then-close can't
    // run "disconnected" before "connected" has counted the connection.
    let presence = ctx.presence.connected(userId).catch((err) => req.log.error({ err }, "presence failed"));
    socket.on("close", () => {
      ctx.metrics.sockets.dec();
      ctx.hub.remove(userId, socket);
      presence = presence.then(() => ctx.presence.disconnected(userId)).catch((err) => req.log.error({ err }, "presence failed"));
    });
    socket.on("message", (data: Buffer, isBinary: boolean) => {
      if (isBinary || data.length > MAX_FRAME) return;
      let parsed: unknown;
      try {
        parsed = JSON.parse(data.toString("utf8"));
      } catch {
        return; // ignore garbage rather than drop the connection
      }
      const event = ClientEvent.safeParse(parsed);
      if (!event.success) return;
      if (event.data.type === "typing") {
        void ctx.typing.typing(userId, event.data.chatId).catch((err) => req.log.error({ err }, "typing relay failed"));
      }
    });
    socket.send(JSON.stringify({ type: "hello", userId }));
  });
}
