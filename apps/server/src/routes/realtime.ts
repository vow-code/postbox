import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";

/**
 * GET /ws  Upgrades to a websocket that pushes ServerEvents. The browser sends
 * the session cookie with the upgrade, so no token goes in the URL (where it
 * could end up in logs). Sending stays on plain HTTP; the socket only delivers.
 */
export async function realtimeRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/ws", { websocket: true }, async (socket, req) => {
    const auth = await ctx.authenticate(req);
    if (!auth) {
      socket.close(4401, "unauthorized");
      return;
    }
    ctx.hub.add(auth.user.id, socket, auth.session.id);
    socket.on("close", () => ctx.hub.remove(auth.user.id, socket));
    socket.send(JSON.stringify({ type: "hello", userId: auth.user.id }));
  });
}
