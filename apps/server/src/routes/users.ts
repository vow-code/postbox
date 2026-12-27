import { type PresenceDto, Username } from "@postbox/shared";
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

  /** Online / last seen for everyone you share a chat with (and no one else). */
  app.get("/api/presence", { preHandler: ctx.requireUser }, async (req): Promise<PresenceDto[]> =>
    ctx.presence.forContactsOf(req.user!.id),
  );
}
