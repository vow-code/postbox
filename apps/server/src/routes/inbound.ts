import { timingSafeEqual } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { HttpError } from "../errors.js";
import { type ReplyAddresses, bareAddress, clientIdFor, extractReply } from "../mail/inbound.js";
import { parse } from "../validate.js";

/** What the email forwarder posts (see docs/EMAIL.md for a Cloudflare Email Worker that sends this). */
const InboundEmail = z.object({
  from: z.string().min(3).max(320),
  to: z.union([z.string(), z.array(z.string())]),
  text: z.string().max(200_000),
  messageId: z.string().max(998).optional(),
});

/**
 * POST /api/inbound/email  Turns an email reply into a chat message.
 *
 * Checks, in order: the forwarder's shared secret; a reply address with a
 * valid signature (so it names one chat and one person); the sender's email
 * matching that person (a reply from anyone else is refused); and that they're
 * still in the chat. Only the new text is posted, not the quoted email below
 * it. The email's Message-ID makes retries safe.
 */
export async function inboundRoutes(app: FastifyInstance, ctx: AppContext, replies: ReplyAddresses, secret: string) {
  const expected = Buffer.from(secret);

  app.post("/api/inbound/email", { bodyLimit: 512 * 1024 }, async (req, reply) => {
    const given = Buffer.from(String(req.headers["x-postbox-inbound-secret"] ?? ""));
    if (given.length !== expected.length || !timingSafeEqual(given, expected)) throw new HttpError(401, "Unknown sender.");

    const email = parse(InboundEmail, req.body);
    const recipients = (Array.isArray(email.to) ? email.to : email.to.split(",")).map(bareAddress);
    const target = recipients.map((r) => replies.parse(r)).find(Boolean);
    if (!target) throw new HttpError(404, "That isn't a reply address.");

    const user = await ctx.store.findUserById(target.userId);
    // The address is personal: a reply forwarded or sent by someone else doesn't post.
    if (!user || user.email !== bareAddress(email.from)) throw new HttpError(403, "This reply address belongs to someone else.");

    const body = extractReply(email.text).slice(0, 4000);
    if (!body) throw new HttpError(422, "The reply was empty.");

    // sendMessage checks membership (404 if they've left) and delivers live to everyone.
    const { message, created } = await ctx.chats.sendMessage(
      user,
      target.chatId,
      body,
      email.messageId ? clientIdFor(email.messageId) : undefined,
    );
    if (created) ctx.metrics.messages.inc();
    return reply.code(created ? 201 : 200).send({ ok: true, messageId: message.id });
  });
}
