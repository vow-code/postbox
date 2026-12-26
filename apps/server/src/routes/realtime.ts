import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";

/**
 * GET /ws?token=...  Upgrades to a websocket that pushes ServerEvents.
 * Sending stays on plain HTTP (POST /api/chats/:id/messages), which keeps
 * writes validated, testable and retryable; the socket only delivers.
 */
export async function realtimeRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get<{ Querystring: { token?: string } }>("/ws", { websocket: true }, async (socket, req) => {
    const userId = await ctx.tokens.verify(req.query.token);
    const user = userId ? await ctx.store.findUserById(userId) : null;
    if (!user) {
      socket.close(4401, "unauthorized");
      return;
    }
    ctx.hub.add(user.id, socket);
    socket.on("close", () => ctx.hub.remove(user.id, socket));
    socket.send(JSON.stringify({ type: "hello", userId: user.id }));
  });
}
