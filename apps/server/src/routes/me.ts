import { NotificationSettingsBody, PrivacySettingsBody, type SessionDto, SetUsernameBody, UpdateMeBody } from "@postbox/shared";
import type { FastifyInstance } from "fastify";
import { RateLimiter } from "../auth/rate-limit.js";
import { describeDevice } from "../auth/sessions.js";
import type { AppContext } from "../context.js";
import { HttpError } from "../errors.js";
import type { User } from "../store/types.js";
import { toUserDto } from "../services/auth.js";
import { parse } from "../validate.js";

export async function meRoutes(app: FastifyInstance, ctx: AppContext) {
  const auth = { preHandler: ctx.requireUser };
  // Every profile change is broadcast to all your contacts, so cap how often it can happen.
  const profileChanges = new RateLimiter(30, 60 * 60 * 1000);
  const limitProfile = (userId: string) => {
    if (!profileChanges.take(userId)) throw new HttpError(429, "Too many profile changes. Try again later.");
  };

  /** Tells everyone who shares a chat with this user, each with only what they may see. */
  async function broadcastProfile(user: User) {
    for (const id of await ctx.store.listContactIds(user.id)) {
      ctx.hub.sendTo([id], { type: "user.updated", user: toUserDto(user, id) });
    }
  }

  app.get("/api/me", auth, async (req) => toUserDto(req.user!, req.user!.id));

  /** Change your display name; everyone you chat with sees it update live. */
  app.patch("/api/me", auth, async (req) => {
    const { displayName } = parse(UpdateMeBody, req.body);
    limitProfile(req.user!.id);
    const user = await ctx.store.updateDisplayName(req.user!.id, displayName);
    await broadcastProfile(user);
    return toUserDto(user, user.id);
  });

  /** How often to email you about unread messages while you're away. */
  app.put("/api/me/notifications", auth, async (req) => {
    const { emailDigest } = parse(NotificationSettingsBody, req.body);
    const user = await ctx.store.setEmailDigest(req.user!.id, emailDigest);
    return toUserDto(user, user.id);
  });

  /** Who can start a chat with you or add you to a group. */
  app.put("/api/me/privacy", auth, async (req) => {
    const { whoCanMessage } = parse(PrivacySettingsBody, req.body);
    const user = await ctx.store.setWhoCanMessage(req.user!.id, whoCanMessage);
    return toUserDto(user, user.id);
  });

  /** Pick or change your @username. */
  app.put("/api/me/username", auth, async (req) => {
    const { username } = parse(SetUsernameBody, req.body);
    limitProfile(req.user!.id);
    const me = req.user!;
    const user = await ctx.store.setUsername(me.id, username);
    if (!user) throw new HttpError(409, `@${username} is taken. Try another.`);
    // The default display name is the start of the email; swap it for the username so the email stays private.
    const updated =
      user.displayName === user.email.split("@")[0] ? await ctx.store.updateDisplayName(user.id, username) : user;
    await broadcastProfile(updated);
    return toUserDto(updated, updated.id);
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
