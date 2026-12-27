import { PushSubscriptionBody } from "@postbox/shared";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { parse } from "../validate.js";

/** Web Push: the server's public key, and turning notifications on or off for one browser. */
export async function pushRoutes(app: FastifyInstance, ctx: AppContext) {
  const auth = { preHandler: ctx.requireUser };

  app.get("/api/push/key", async () => ({ publicKey: ctx.push.vapid.publicKey }));

  app.post("/api/push/subscriptions", auth, async (req, reply) => {
    const { endpoint, keys } = parse(PushSubscriptionBody, req.body);
    await ctx.store.savePushSubscription({ endpoint, userId: req.user!.id, p256dh: keys.p256dh, auth: keys.auth });
    return reply.code(204).send();
  });

  app.delete("/api/push/subscriptions", auth, async (req, reply) => {
    const { endpoint } = parse(PushSubscriptionBody.pick({ endpoint: true }), req.body);
    await ctx.store.deletePushSubscription(endpoint, req.user!.id);
    return reply.code(204).send();
  });
}
