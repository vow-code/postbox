import { RequestCodeBody, VerifyCodeBody } from "@postbox/shared";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { toUserDto } from "../services/auth.js";
import { parse } from "../validate.js";

export async function authRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/api/auth/request-code", async (req, reply) => {
    const { email } = parse(RequestCodeBody, req.body);
    await ctx.auth.requestCode(email, req.ip);
    return reply.code(204).send();
  });

  app.post("/api/auth/verify", async (req) => {
    const { email, code } = parse(VerifyCodeBody, req.body);
    return ctx.auth.verifyCode(email, code, req.ip);
  });

  app.get("/api/me", { preHandler: ctx.requireUser }, async (req) => toUserDto(req.user!));
}
