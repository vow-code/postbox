import type { ChatDto, MessageDto } from "@postbox/shared";
import { RateLimiter } from "../auth/rate-limit.js";
import { HttpError } from "../errors.js";
import type { Mailer } from "../mail/mailer.js";
import { inviteEmail } from "../mail/templates.js";
import { newId } from "../ids.js";
import type { Hub } from "../realtime/hub.js";
import type { Chat, Message, Store, User } from "../store/types.js";
import { toUserDto } from "./auth.js";

export function toMessageDto(m: Message): MessageDto {
  return {
    id: m.id,
    chatId: m.chatId,
    senderId: m.senderId,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
    clientId: m.clientId,
  };
}

export interface InviteOptions {
  mailer: Mailer;
  appUrl: string;
  log?: (msg: string, err?: unknown) => void;
}

export class ChatService {
  // Invite emails go to people who never signed up, so they're capped tightly:
  // per sender (no bulk inviting) and per recipient (nobody gets flooded).
  private invitesBySender = new RateLimiter(20, 60 * 60 * 1000);
  private invitesByRecipient = new RateLimiter(3, 60 * 60 * 1000);
  // Generous for people, tight for scripts: two messages a second sustained,
  // 30 new chats an hour, and receipts (sent automatically) ten a second.
  private sendsByUser = new RateLimiter(120, 60 * 1000);
  private chatsByUser = new RateLimiter(30, 60 * 60 * 1000);
  private receiptsByUser = new RateLimiter(600, 60 * 1000);

  constructor(
    private store: Store,
    private hub: Hub,
    private invites?: InviteOptions,
  ) {}

  /**
   * Starts a chat with people by @username or email. Emails that have no account
   * yet get an invited user record, so the chat is waiting for them when they
   * first sign in. Asking for a direct chat that already exists returns it.
   */
  async createChat(
    me: User,
    recipients: Array<{ username: string } | { email: string }>,
    name?: string,
  ): Promise<{ chat: ChatDto; created: boolean }> {
    if (!this.chatsByUser.take(me.id)) throw new HttpError(429, "That's a lot of new chats. Try again later.");
    const found = await Promise.all(
      recipients.map(async (r) => {
        if ("email" in r) return this.store.upsertUserByEmail(r.email);
        const user = await this.store.findUserByUsername(r.username);
        if (!user) throw new HttpError(404, `No one on Postbox is called @${r.username}.`);
        return user;
      }),
    );
    const byId = new Map(found.filter((u) => u.id !== me.id).map((u) => [u.id, u]));
    const users = [...byId.values()];
    if (users.length === 0) throw new HttpError(400, "Add at least one person other than yourself.");
    const memberIds = [me.id, ...users.map((u) => u.id)];
    const isDirect = users.length === 1 && !name;

    if (isDirect) {
      const directKey = [...memberIds].sort().join(":");
      const existing = await this.store.findDirectChat(directKey);
      if (existing) return { chat: await this.toChatDto(existing, me.id), created: false };
      const chat = await this.store.createChat(
        { id: newId("cht"), kind: "direct", name: null, createdBy: me.id, createdAt: new Date(), directKey },
        memberIds,
      );
      await this.sendInvites(me, users, null);
      return { chat: await this.announce(chat, memberIds, me.id), created: true };
    }

    if (!name) throw new HttpError(400, "Give the group a name.");
    const chat = await this.store.createChat(
      { id: newId("cht"), kind: "group", name, createdBy: me.id, createdAt: new Date(), directKey: null },
      memberIds,
    );
    await this.sendInvites(me, users, name);
    return { chat: await this.announce(chat, memberIds, me.id), created: true };
  }

  /**
   * Emails people who haven't joined yet. Best effort: a failed or rate-limited
   * invite never stops the chat from being created, because it's waiting for
   * them in the app either way.
   */
  private async sendInvites(me: User, users: User[], chatName: string | null) {
    if (!this.invites) return;
    const { mailer, appUrl, log } = this.invites;
    const pending = users.filter((u) => u.joinedAt === null);
    await Promise.all(
      pending.map(async (u) => {
        if (!this.invitesBySender.take(me.id) || !this.invitesByRecipient.take(u.email)) return;
        try {
          await mailer.send(inviteEmail(u.email, me, chatName, appUrl));
        } catch (err) {
          log?.(`invite email to ${u.email} failed`, err);
        }
      }),
    );
  }

  async listChats(me: User): Promise<ChatDto[]> {
    const chats = await this.store.listChatsForUser(me.id);
    const dtos = await Promise.all(chats.map((c) => this.toChatDto(c, me.id)));
    // Most recent activity first, like every messenger.
    const activity = (c: ChatDto) => c.lastMessage?.createdAt ?? c.createdAt;
    return dtos.sort((a, b) => activity(b).localeCompare(activity(a)));
  }

  async listMessages(me: User, chatId: string, opts: { before?: string; limit: number }): Promise<MessageDto[]> {
    await this.requireMember(chatId, me.id);
    const messages = await this.store.listMessages(chatId, opts);
    return messages.map(toMessageDto);
  }

  /**
   * Saves and delivers a message. With a clientId the send is idempotent: a retry
   * returns the saved message without saving or delivering it a second time.
   */
  async sendMessage(
    me: User,
    chatId: string,
    body: string,
    clientId?: string,
  ): Promise<{ message: MessageDto; created: boolean }> {
    if (!this.sendsByUser.take(me.id)) throw new HttpError(429, "You're sending messages very fast. Wait a moment.");
    // The member list is needed for delivery anyway, so it doubles as the access check.
    const members = await this.membersIncluding(chatId, me.id);
    const { message, created } = await this.store.addMessage({
      id: newId("msg"),
      chatId,
      senderId: me.id,
      body,
      clientId: clientId ?? null,
      createdAt: new Date(),
    });
    if (message.chatId !== chatId) throw new HttpError(409, "That message id was already used in another chat.");
    const dto = toMessageDto(message);
    if (created) this.hub.sendTo(members, { type: "message.created", message: dto });
    return { message: dto, created };
  }

  /**
   * Moves the caller's delivered/read markers forward and tells the chat, so
   * senders' ticks update live. Markers must name a message in this chat.
   */
  async markReceipts(me: User, chatId: string, upTo: { deliveredUpTo?: string; readUpTo?: string }) {
    if (!this.receiptsByUser.take(me.id)) throw new HttpError(429, "Too many updates. Wait a moment.");
    const members = await this.membersIncluding(chatId, me.id);
    for (const id of [upTo.deliveredUpTo, upTo.readUpTo]) {
      if (id && !(await this.store.findMessage(chatId, id))) throw new HttpError(400, "That message isn't in this chat.");
    }
    const before = (await this.store.listReceipts(chatId)).find((r) => r.userId === me.id);
    const receipt = await this.store.advanceReceipt(chatId, me.id, { delivered: upTo.deliveredUpTo, read: upTo.readUpTo });
    const changed = before?.deliveredUpTo !== receipt.deliveredUpTo || before?.readUpTo !== receipt.readUpTo;
    if (changed) {
      this.hub.sendTo(members, { type: "receipt.updated", chatId, receipt });
    }
    return receipt;
  }

  /**
   * Catch-up after being offline: every message in the user's chats after
   * `since`, oldest first, in pages. Fetching one extra row tells us whether
   * there's another page without a separate count query.
   */
  async sync(me: User, since: string | undefined, limit: number) {
    const rows = await this.store.listMessagesSince(me.id, since, limit + 1);
    const hasMore = Boolean(since) && rows.length > limit;
    const page = since ? rows.slice(0, limit) : rows.slice(-limit);
    return { messages: page.map(toMessageDto), hasMore };
  }

  /**
   * One query: a membership row only exists for a chat that exists, so this
   * answers both "is there such a chat" and "is it yours". Same 404 either
   * way, so ids can't be probed.
   */
  private async requireMember(chatId: string, userId: string) {
    if (!(await this.store.isMember(chatId, userId))) throw new HttpError(404, "Chat not found.");
  }

  /** The member list, checked to include the caller (one query instead of two). */
  private async membersIncluding(chatId: string, userId: string) {
    const members = await this.store.listMemberIds(chatId);
    if (!members.includes(userId)) throw new HttpError(404, "Chat not found.");
    return members;
  }

  private async announce(chat: Chat, memberIds: string[], viewerId: string): Promise<ChatDto> {
    for (const id of memberIds) {
      this.hub.sendTo([id], { type: "chat.created", chat: await this.toChatDto(chat, id) });
    }
    return this.toChatDto(chat, viewerId);
  }

  private async toChatDto(chat: Chat, viewerId: string): Promise<ChatDto> {
    const memberIds = await this.store.listMemberIds(chat.id);
    const members = (await Promise.all(memberIds.map((id) => this.store.findUserById(id)))).filter(
      (u): u is User => Boolean(u),
    );
    const last = await this.store.lastMessage(chat.id);
    const receipts = await this.store.listReceipts(chat.id);
    const other = members.find((m) => m.id !== viewerId);
    const title = chat.kind === "group" ? (chat.name ?? "Group") : (other?.displayName ?? "Chat");
    return {
      id: chat.id,
      kind: chat.kind,
      title,
      members: members.map((m) => toUserDto(m, viewerId)),
      lastMessage: last ? toMessageDto(last) : null,
      createdAt: chat.createdAt.toISOString(),
      receipts,
      unreadCount: await this.store.countUnread(chat.id, viewerId, receipts.find((r) => r.userId === viewerId)?.readUpTo ?? null),
    };
  }
}
