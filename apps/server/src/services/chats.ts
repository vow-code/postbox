import type { ChatDto, MessageDto } from "@postbox/shared";
import { HttpError } from "../errors.js";
import { newId } from "../ids.js";
import type { Hub } from "../realtime/hub.js";
import type { Chat, Message, Store, User } from "../store/types.js";
import { toUserDto } from "./auth.js";

export function toMessageDto(m: Message): MessageDto {
  return { id: m.id, chatId: m.chatId, senderId: m.senderId, body: m.body, createdAt: m.createdAt.toISOString() };
}

export class ChatService {
  constructor(
    private store: Store,
    private hub: Hub,
  ) {}

  /**
   * Starts a chat with people by email. Emails that have no account yet get an
   * invited user record, so the chat is waiting for them when they first sign in.
   * Asking for a direct chat that already exists returns the existing one.
   */
  async createChat(me: User, emails: string[], name?: string): Promise<{ chat: ChatDto; created: boolean }> {
    const others = [...new Set(emails)].filter((e) => e !== me.email);
    if (others.length === 0) throw new HttpError(400, "Add at least one email other than your own.");

    const users = await Promise.all(others.map((e) => this.store.upsertUserByEmail(e)));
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
      return { chat: await this.announce(chat, memberIds, me.id), created: true };
    }

    if (!name) throw new HttpError(400, "Give the group a name.");
    const chat = await this.store.createChat(
      { id: newId("cht"), kind: "group", name, createdBy: me.id, createdAt: new Date(), directKey: null },
      memberIds,
    );
    return { chat: await this.announce(chat, memberIds, me.id), created: true };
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

  async sendMessage(me: User, chatId: string, body: string): Promise<MessageDto> {
    await this.requireMember(chatId, me.id);
    const message = await this.store.addMessage({
      id: newId("msg"),
      chatId,
      senderId: me.id,
      body,
      createdAt: new Date(),
    });
    const dto = toMessageDto(message);
    this.hub.sendTo(await this.store.listMemberIds(chatId), { type: "message.created", message: dto });
    return dto;
  }

  private async requireMember(chatId: string, userId: string) {
    const chat = await this.store.findChatById(chatId);
    // Same answer for "doesn't exist" and "not yours", so ids can't be probed.
    if (!chat || !(await this.store.isMember(chatId, userId))) throw new HttpError(404, "Chat not found.");
    return chat;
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
    const other = members.find((m) => m.id !== viewerId);
    const title = chat.kind === "group" ? (chat.name ?? "Group") : (other?.displayName ?? "Chat");
    return {
      id: chat.id,
      kind: chat.kind,
      title,
      members: members.map(toUserDto),
      lastMessage: last ? toMessageDto(last) : null,
      createdAt: chat.createdAt.toISOString(),
    };
  }
}
