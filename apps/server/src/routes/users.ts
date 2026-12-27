import { type PresenceDto, ReportBody, Username } from "@postbox/shared";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { HttpError } from "../errors.js";
import { toUserDto } from "../services/auth.js";
import { parse } from "../validate.js";

export async function userRoutes(app: FastifyInstance, ctx: AppContext) {
  /** Look someone up by @username before starting a chat. Never returns an email. */
  app.get<{ Params: { username: string } }>("/api/users/:username", { preHandler: ctx.requireUser }, async (req) => {
    const username = parse(Username, req.params.username);
    const user = await ctx.store.findUserByUsername(username);
    if (!user) throw new HttpError(404, `No one on Postbox is called @${username}.`);
    return toUserDto(user, req.user!.id);
  });

  /** People you've blocked. */
  app.get("/api/blocks", { preHandler: ctx.requireUser }, async (req) => ctx.chats.listBlocked(req.user!));

  /** Block someone: they can't message you in your direct chat, start a new one, add you to groups, or see when you're online. */
  app.put<{ Params: { userId: string } }>("/api/blocks/:userId", { preHandler: ctx.requireUser }, async (req, reply) => {
    await ctx.chats.setBlock(req.user!, req.params.userId, true);
    return reply.code(204).send();
  });

  app.delete<{ Params: { userId: string } }>("/api/blocks/:userId", { preHandler: ctx.requireUser }, async (req, reply) => {
    await ctx.chats.setBlock(req.user!, req.params.userId, false);
    return reply.code(204).send();
  });

  /** Report someone to whoever runs this server (and block them, unless `block: false`). */
  app.post("/api/reports", { preHandler: ctx.requireUser }, async (req, reply) => {
    const body = parse(ReportBody, req.body);
    const report = await ctx.chats.report(req.user!, body);
    req.log.warn({ report: report.id, reason: report.reason, evidence: report.evidence.length }, "user reported");
    return reply.code(201).send({ id: report.id, blocked: body.block });
  });

  /** Online / last seen for everyone you share a chat with (and no one else). */
  app.get("/api/presence", { preHandler: ctx.requireUser }, async (req): Promise<PresenceDto[]> =>
    ctx.presence.forContactsOf(req.user!.id),
  );
}
