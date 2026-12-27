import {
  CatchUpBody,
  type CatchUpResponse,
  CreateChatBody,
  ListMessagesQuery,
  ReceiptBody,
  SendMessageBody,
  type SuggestRepliesResponse,
  type SyncResponse,
  SyncQuery,
  parseRecipient,
} from "@postbox/shared";
import type { FastifyInstance } from "fastify";
import type { AppContext } from "../context.js";
import { HttpError } from "../errors.js";
import { parse } from "../validate.js";

export async function chatRoutes(app: FastifyInstance, ctx: AppContext) {
  const auth = { preHandler: ctx.requireUser };

  app.get("/api/chats", auth, async (req) => ctx.chats.listChats(req.user!));

  app.post("/api/chats", auth, async (req, reply) => {
    const { to = [], emails = [], name } = parse(CreateChatBody, req.body);
    const recipients = [...to.map(parseRecipient), ...emails.map((email) => ({ email }))];
    const bad = recipients.find((r) => "error" in r);
    if (bad && "error" in bad) throw new HttpError(400, bad.error);
    const { chat, created } = await ctx.chats.createChat(
      req.user!,
      recipients as Array<{ username: string } | { email: string }>,
      name,
    );
    return reply.code(created ? 201 : 200).send(chat);
  });

  app.get<{ Params: { id: string } }>("/api/chats/:id/messages", auth, async (req) => {
    const query = parse(ListMessagesQuery, req.query);
    return ctx.chats.listMessages(req.user!, req.params.id, query);
  });

  app.post<{ Params: { id: string } }>("/api/chats/:id/messages", auth, async (req, reply) => {
    const { body, clientId } = parse(SendMessageBody, req.body);
    const { message, created } = await ctx.chats.sendMessage(req.user!, req.params.id, body, clientId);
    if (created) ctx.metrics.messages.inc();
    // 201 for a new message, 200 when a retry matched one that was already saved.
    return reply.code(created ? 201 : 200).send(message);
  });

  /** Delivery and read receipts: move your markers forward in a chat. */
  app.post<{ Params: { id: string } }>("/api/chats/:id/receipts", auth, async (req) => {
    const body = parse(ReceiptBody, req.body);
    return ctx.chats.markReceipts(req.user!, req.params.id, body);
  });

  /** Offline catch-up: messages in all your chats after `since`. */
  app.get("/api/sync", auth, async (req): Promise<SyncResponse> => {
    const { since, limit } = parse(SyncQuery, req.query);
    return ctx.chats.sync(req.user!, since, limit);
  });

  /** "Catch me up": an AI summary of what you missed in a chat. */
  app.post<{ Params: { id: string } }>("/api/chats/:id/catch-up", auth, async (req): Promise<CatchUpResponse> => {
    if (!ctx.catchUp) throw new HttpError(404, "Catch me up isn't switched on for this server.");
    const { since } = parse(CatchUpBody, req.body ?? {});
    return ctx.catchUp.catchUp(req.user!, req.params.id, since);
  });

  /** Suggested replies: drafts for the composer. The server never sends them. */
  app.post<{ Params: { id: string } }>("/api/chats/:id/suggest-replies", auth, async (req): Promise<SuggestRepliesResponse> => {
    if (!ctx.suggest) throw new HttpError(404, "Suggested replies aren't switched on for this server.");
    return ctx.suggest.suggest(req.user!, req.params.id);
  });
}
