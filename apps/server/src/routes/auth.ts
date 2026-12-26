import { RequestCodeBody, VerifyCodeBody } from "@postbox/shared";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { parse } from "../validate.js";

export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/auth/request-code", async (req, reply) => {
    const { email } = parse(RequestCodeBody, req.body);
    await ctx.auth.requestCode(email, req.ip);
    return reply.code(204).send();
  });

  app.post("/api/auth/verify", async (req, reply) => {
    const { email, code } = parse(VerifyCodeBody, req.body);
    const { token, user } = await ctx.auth.verifyCode(email, code, req.ip, req.headers["user-agent"]);
    ctx.setSessionCookie(reply, token);
    return { user };
  });

  /** Signs out this device only. */
  app.post("/api/auth/sign-out", { preHandler: ctx.requireUser }, async (req, reply) => {
    await ctx.sessions.revoke(req.session!.id);
    ctx.hub.closeSessions([req.session!.id]);
    ctx.clearSessionCookie(reply);
    return reply.code(204).send();
  });

  /** Signs out every device, e.g. after losing a laptop. Their open sockets close at once. */
  app.post("/api/auth/sign-out-everywhere", { preHandler: ctx.requireUser }, async (req, reply) => {
    const ids = await ctx.sessions.revokeAll(req.user!.id);
    ctx.hub.closeSessions(ids);
    ctx.clearSessionCookie(reply);
    return reply.code(204).send();
  });
}
