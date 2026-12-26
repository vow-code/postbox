import { type SessionDto, UpdateMeBody } from "@postbox/shared";
import type { FastifyInstance } from "fastify";
import { describeDevice } from "../auth/sessions.js";
import type { AppContext } from "../context.js";
import { toUserDto } from "../services/auth.js";
import { parse } from "../validate.js";

export async function meRoutes(app: FastifyInstance, ctx: AppContext) {
  const auth = { preHandler: ctx.requireUser };

  app.get("/api/me", auth, async (req) => toUserDto(req.user!));

  /** Change your display name; everyone you chat with sees it update live. */
  app.patch("/api/me", auth, async (req) => {
    const { displayName } = parse(UpdateMeBody, req.body);
    const user = toUserDto(await ctx.store.updateDisplayName(req.user!.id, displayName));
    ctx.hub.sendTo(await ctx.store.listContactIds(user.id), { type: "user.updated", user });
    return user;
  });

  /** Devices you're signed in on. */
  app.get("/api/me/sessions", auth, async (req): Promise<SessionDto[]> => {
    const sessions = await ctx.store.listSessionsForUser(req.user!.id);
    return sessions.map((s) => ({
      id: s.id,
      device: describeDevice(s.userAgent),
      createdAt: s.createdAt.toISOString(),
      lastSeenAt: s.lastSeenAt.toISOString(),
      current: s.id === req.session!.id,
    }));
  });
}
