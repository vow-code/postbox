import { newId } from "../ids.js";
import type { Attachment, Chat, LoginCode, Message, PushSubscription, Receipt, Report, Session, Store, User } from "./types.js";

/** In-memory store for development and tests. Data is lost on restart. */
const WORD = /[\p{L}\p{M}\p{N}]+/gu;

export class MemoryStore implements Store {
  private users = new Map<string, User>();
  private usersByEmail = new Map<string, string>();
  private codes = new Map<string, LoginCode>();
  private chats = new Map<string, Chat>();
  private members = new Map<string, Set<string>>(); // chatId -> userIds
  private admins = new Map<string, Set<string>>(); // chatId -> admin userIds
  private pushSubs = new Map<string, PushSubscription>();
  private attachments = new Map<string, Attachment>();
  private blobs = new Map<string, Uint8Array>();
  private blocks = new Map<string, Date>(); // "blocker:blocked" -> when
  private reports: Report[] = [];
  private reactions = new Map<string, Map<string, string>>(); // messageId -> userId -> emoji
  private chatsByUser = new Map<string, Set<string>>(); // userId -> chatIds
  private messages = new Map<string, Message[]>(); // chatId -> messages, oldest first
  private sessions = new Map<string, Session>();
  private byClientId = new Map<string, Message>(); // "senderId:clientId" -> message
  private receipts = new Map<string, Map<string, Receipt>>(); // chatId -> userId -> cursors

  async findUserByEmail(email: string) {
    const id = this.usersByEmail.get(email);
    return id ? (this.users.get(id) ?? null) : null;
  }

  async findUserById(id: string) {
    return this.users.get(id) ?? null;
  }

  async ping() {}

  async upsertUserByEmail(email: string) {
    const existing = await this.findUserByEmail(email);
    if (existing) return existing;
    const user: User = {
      id: newId("usr"),
      email,
      username: null,
      displayName: email.split("@")[0] ?? email,
      joinedAt: null,
      lastSeenAt: null,
      emailDigest: "hourly",
      lastDigestAt: null,
      digestedUpTo: null,
      whoCanMessage: "everyone",
      createdAt: new Date(),
    };
    this.users.set(user.id, user);
    this.usersByEmail.set(email, user.id);
    return user;
  }

  async markJoined(userId: string, at: Date) {
    const user = this.users.get(userId);
    if (!user) throw new Error(`No user ${userId}`);
    if (!user.joinedAt) user.joinedAt = at;
    return user;
  }

  async updateDisplayName(userId: string, displayName: string) {
    const user = this.users.get(userId);
    if (!user) throw new Error(`No user ${userId}`);
    user.displayName = displayName;
    return user;
  }

  async findUserByUsername(username: string) {
    for (const u of this.users.values()) if (u.username === username) return u;
    return null;
  }

  async setLastSeen(userId: string, at: Date) {
    const user = this.users.get(userId);
    if (user) user.lastSeenAt = at;
  }

  async setWhoCanMessage(userId: string, value: User["whoCanMessage"]) {
    const user = this.users.get(userId);
    if (!user) throw new Error(`No user ${userId}`);
    user.whoCanMessage = value;
    return user;
  }

  async setBlock(blockerId: string, blockedId: string, on: boolean) {
    const key = `${blockerId}:${blockedId}`;
    if (on) this.blocks.set(key, this.blocks.get(key) ?? new Date());
    else this.blocks.delete(key);
  }

  async listBlocked(blockerId: string) {
    return [...this.blocks]
      .filter(([key]) => key.startsWith(`${blockerId}:`))
      .sort((a, b) => b[1].getTime() - a[1].getTime())
      .map(([key]) => this.users.get(key.split(":")[1]!))
      .filter((u): u is User => Boolean(u));
  }

  async listMembersForSend(chatId: string) {
    const ids = [...(this.members.get(chatId) ?? [])];
    const direct = this.chats.get(chatId)?.kind === "direct";
    const blockers = direct ? ids.filter((a) => ids.some((b) => b !== a && this.blocks.has(`${a}:${b}`))) : [];
    return { ids, blockers };
  }

  async savePushSubscription(sub: PushSubscription) {
    this.pushSubs.set(sub.endpoint, { ...sub });
  }

  async deletePushSubscription(endpoint: string, userId?: string) {
    const sub = this.pushSubs.get(endpoint);
    if (sub && (!userId || sub.userId === userId)) this.pushSubs.delete(endpoint);
  }

  async listPushSubscriptions(userIds: string[]) {
    const wanted = new Set(userIds);
    return [...this.pushSubs.values()].filter((s) => wanted.has(s.userId)).map((s) => ({ ...s }));
  }

  async createAttachment(a: Attachment) {
    this.attachments.set(a.id, { ...a });
  }

  async findAttachment(id: string) {
    const a = this.attachments.get(id);
    return a ? { ...a } : null;
  }

  async markUploaded(id: string, at: Date) {
    const a = this.attachments.get(id);
    if (a) a.uploadedAt = at;
  }

  async attachToMessage(ids: string[], messageId: string, uploaderId: string, chatId: string) {
    let n = 0;
    for (const id of ids) {
      const a = this.attachments.get(id);
      if (a && a.uploaderId === uploaderId && a.chatId === chatId && a.uploadedAt && !a.messageId) {
        a.messageId = messageId;
        n++;
      }
    }
    return n;
  }

  async listAttachments(messageIds: string[]) {
    const wanted = new Set(messageIds);
    return [...this.attachments.values()]
      .filter((a) => a.messageId && wanted.has(a.messageId))
      .sort((a, b) => (a.id < b.id ? -1 : 1))
      .map((a) => ({ ...a }));
  }

  async deleteAttachmentsOf(messageId: string) {
    const gone = [...this.attachments.values()].filter((a) => a.messageId === messageId);
    for (const a of gone) {
      this.attachments.delete(a.id);
      this.blobs.delete(a.id);
    }
    return gone;
  }

  async putBlob(attachmentId: string, data: Uint8Array) {
    this.blobs.set(attachmentId, data);
  }

  async getBlob(attachmentId: string) {
    return this.blobs.get(attachmentId) ?? null;
  }

  async listBlockerIds(blockedId: string) {
    return [...this.blocks.keys()].filter((key) => key.endsWith(`:${blockedId}`)).map((key) => key.split(":")[0]!);
  }

  async blocksBetween(a: string, b: string) {
    return { aBlockedB: this.blocks.has(`${a}:${b}`), bBlockedA: this.blocks.has(`${b}:${a}`) };
  }

  async addReport(report: Report) {
    this.reports.push(report);
  }

  async listReports(limit: number) {
    return this.reports.slice(-limit).reverse();
  }

  async setEmailDigest(userId: string, value: User["emailDigest"]) {
    const user = this.users.get(userId);
    if (!user) throw new Error(`No user ${userId}`);
    user.emailDigest = value;
    return user;
  }

  async listDigestCandidates(awayBefore: Date, limit: number) {
    return [...this.users.values()]
      .filter((u) => u.joinedAt && u.emailDigest !== "off" && (!u.lastSeenAt || u.lastSeenAt < awayBefore))
      .slice(0, limit);
  }

  async unreadForDigest(userId: string, after: string | null, limit: number) {
    const out: Message[] = [];
    for (const chatId of this.chatsByUser.get(userId) ?? []) {
      const read = this.receipts.get(chatId)?.get(userId)?.readUpTo ?? "";
      for (const m of this.messages.get(chatId) ?? []) {
        if (m.senderId !== userId && m.id > read && m.id > (after ?? "")) out.push(m);
      }
    }
    out.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return out.slice(0, limit);
  }

  async claimDigest(userId: string, at: Date, notBefore: Date, upTo: string) {
    const user = this.users.get(userId);
    if (!user || (user.lastDigestAt && user.lastDigestAt >= notBefore)) return false;
    user.lastDigestAt = at;
    if (!user.digestedUpTo || upTo > user.digestedUpTo) user.digestedUpTo = upTo;
    return true;
  }

  async findUsersByIds(ids: string[]) {
    return ids.flatMap((id) => {
      const user = this.users.get(id);
      return user ? [user] : [];
    });
  }

  async setUsername(userId: string, username: string) {
    const taken = await this.findUserByUsername(username);
    if (taken && taken.id !== userId) return null;
    const user = this.users.get(userId);
    if (!user) throw new Error(`No user ${userId}`);
    user.username = username;
    return user;
  }

  async createSession(session: Session) {
    this.sessions.set(session.id, { ...session });
    return session;
  }

  async findSessionWithUser(tokenHash: string) {
    const session = await this.findSessionByTokenHash(tokenHash);
    const user = session && this.users.get(session.userId);
    return session && user ? { session, user } : null;
  }

  async findSessionByTokenHash(tokenHash: string) {
    for (const s of this.sessions.values()) if (s.tokenHash === tokenHash) return { ...s };
    return null;
  }

  async touchSession(id: string, at: Date) {
    const s = this.sessions.get(id);
    if (s) s.lastSeenAt = at;
  }

  async deleteSession(id: string) {
    this.sessions.delete(id);
  }

  async deleteSessionsForUser(userId: string) {
    const ids = [...this.sessions.values()].filter((s) => s.userId === userId).map((s) => s.id);
    ids.forEach((id) => this.sessions.delete(id));
    return ids;
  }

  async listSessionsForUser(userId: string) {
    return [...this.sessions.values()].filter((s) => s.userId === userId).map((s) => ({ ...s }));
  }

  async listContactIds(userId: string) {
    const ids = new Set<string>([userId]);
    for (const chatId of this.chatsByUser.get(userId) ?? []) {
      for (const member of this.members.get(chatId) ?? []) ids.add(member);
    }
    return [...ids];
  }

  async saveLoginCode(code: LoginCode) {
    this.codes.set(code.email, { ...code });
  }

  async getLoginCode(email: string) {
    const code = this.codes.get(email);
    return code ? { ...code } : null;
  }

  async bumpLoginCodeAttempts(email: string) {
    const code = this.codes.get(email);
    if (code) code.attempts += 1;
  }

  async deleteLoginCode(email: string) {
    this.codes.delete(email);
  }

  async createChat(chat: Chat, memberIds: string[]) {
    this.chats.set(chat.id, chat);
    this.members.set(chat.id, new Set(memberIds));
    this.admins.set(chat.id, new Set([chat.createdBy]));
    this.messages.set(chat.id, []);
    for (const userId of memberIds) {
      let set = this.chatsByUser.get(userId);
      if (!set) this.chatsByUser.set(userId, (set = new Set()));
      set.add(chat.id);
    }
    return chat;
  }

  async listMembers(chatId: string) {
    const admins = this.admins.get(chatId) ?? new Set();
    return [...(this.members.get(chatId) ?? [])].map((userId) => ({
      userId,
      role: (admins.has(userId) ? "admin" : "member") as "admin" | "member",
    }));
  }

  async addMembers(chatId: string, userIds: string[]) {
    const members = this.members.get(chatId);
    if (!members) throw new Error(`No chat ${chatId}`);
    const added = userIds.filter((id) => !members.has(id));
    for (const userId of added) {
      members.add(userId);
      let set = this.chatsByUser.get(userId);
      if (!set) this.chatsByUser.set(userId, (set = new Set()));
      set.add(chatId);
    }
    return added;
  }

  async removeMember(chatId: string, userId: string) {
    this.members.get(chatId)?.delete(userId);
    this.admins.get(chatId)?.delete(userId);
    this.chatsByUser.get(userId)?.delete(chatId);
    this.receipts.get(chatId)?.delete(userId);
  }

  async setRole(chatId: string, userId: string, role: "admin" | "member") {
    if (!this.members.get(chatId)?.has(userId)) return;
    let set = this.admins.get(chatId);
    if (!set) this.admins.set(chatId, (set = new Set()));
    if (role === "admin") set.add(userId);
    else set.delete(userId);
  }

  async renameChat(chatId: string, name: string) {
    const chat = this.chats.get(chatId);
    if (!chat) throw new Error(`No chat ${chatId}`);
    chat.name = name;
    return chat;
  }

  async findDirectChat(directKey: string) {
    for (const chat of this.chats.values()) {
      if (chat.directKey === directKey) return chat;
    }
    return null;
  }

  async findChatById(id: string) {
    return this.chats.get(id) ?? null;
  }

  async listChatsForUser(userId: string) {
    const ids = this.chatsByUser.get(userId) ?? new Set<string>();
    return [...ids].map((id) => this.chats.get(id)).filter((c): c is Chat => Boolean(c));
  }

  async listMemberIds(chatId: string) {
    return [...(this.members.get(chatId) ?? [])];
  }

  async isMember(chatId: string, userId: string) {
    return this.members.get(chatId)?.has(userId) ?? false;
  }

  async listReceipts(chatId: string) {
    const members = [...(this.members.get(chatId) ?? [])];
    const byUser = this.receipts.get(chatId);
    return members.map((userId) => ({ ...(byUser?.get(userId) ?? { userId, deliveredUpTo: null, readUpTo: null }) }));
  }

  async advanceReceipt(chatId: string, userId: string, upTo: { delivered?: string; read?: string }) {
    let byUser = this.receipts.get(chatId);
    if (!byUser) this.receipts.set(chatId, (byUser = new Map()));
    const current = byUser.get(userId) ?? { userId, deliveredUpTo: null, readUpTo: null };
    const max = (a: string | null, b: string | undefined) => (!b ? a : !a || b > a ? b : a);
    const readUpTo = max(current.readUpTo, upTo.read);
    const deliveredUpTo = max(max(current.deliveredUpTo, upTo.delivered), readUpTo ?? undefined);
    const next = { userId, deliveredUpTo, readUpTo };
    byUser.set(userId, next);
    return { ...next };
  }

  async countUnread(chatId: string, userId: string, readUpTo: string | null) {
    return (this.messages.get(chatId) ?? []).filter((m) => m.senderId !== userId && (!readUpTo || m.id > readUpTo))
      .length;
  }

  async listMessagesSince(userId: string, since: string | undefined, limit: number) {
    const all = [...(this.chatsByUser.get(userId) ?? [])].flatMap((chatId) => this.messages.get(chatId) ?? []);
    const newer = since ? all.filter((m) => m.id > since) : all;
    newer.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    return since ? newer.slice(0, limit) : newer.slice(-limit);
  }

  async findMessagesByIds(chatId: string, ids: string[]) {
    const wanted = new Set(ids);
    return (this.messages.get(chatId) ?? []).filter((m) => wanted.has(m.id));
  }

  async setReaction(messageId: string, userId: string, emoji: string | null) {
    let byUser = this.reactions.get(messageId);
    if (!byUser) this.reactions.set(messageId, (byUser = new Map()));
    if (emoji) byUser.set(userId, emoji);
    else byUser.delete(userId);
  }

  async listReactions(messageIds: string[]) {
    return messageIds.flatMap((messageId) =>
      [...(this.reactions.get(messageId) ?? [])].map(([userId, emoji]) => ({ messageId, userId, emoji })),
    );
  }

  async searchMessages(userId: string, terms: string[], opts: { chatId?: string; before?: string; limit: number }) {
    const hits: Message[] = [];
    for (const [chatId, list] of this.messages) {
      if (opts.chatId && chatId !== opts.chatId) continue;
      if (!this.members.get(chatId)?.has(userId)) continue;
      for (const m of list) {
        if (m.kind !== "user" || m.deletedAt || (opts.before && m.id >= opts.before)) continue;
        const words = m.body.toLowerCase().match(WORD) ?? [];
        if (terms.every((t) => words.some((w) => w.startsWith(t)))) hits.push(m);
      }
    }
    return hits.sort((a, b) => (a.id < b.id ? 1 : -1)).slice(0, opts.limit);
  }

  async updateMessage(chatId: string, messageId: string, change: { body: string; editedAt: Date } | { deletedAt: Date }) {
    const list = this.messages.get(chatId) ?? [];
    const i = list.findIndex((m) => m.id === messageId);
    if (i < 0) return null;
    const updated: Message = "deletedAt" in change ? { ...list[i]!, body: "", deletedAt: change.deletedAt } : { ...list[i]!, ...change };
    list[i] = updated;
    if (updated.clientId) this.byClientId.set(`${updated.senderId}:${updated.clientId}`, updated);
    if ("deletedAt" in change) this.reactions.delete(messageId);
    return updated;
  }

  async findMessage(chatId: string, messageId: string) {
    return (this.messages.get(chatId) ?? []).find((m) => m.id === messageId) ?? null;
  }

  async addMessage(message: Message) {
    const list = this.messages.get(message.chatId);
    if (!list) throw new Error(`No chat ${message.chatId}`);
    if (message.clientId) {
      const key = `${message.senderId}:${message.clientId}`;
      const existing = this.byClientId.get(key);
      if (existing) return { message: existing, created: false };
      this.byClientId.set(key, message);
    }
    list.push(message);
    return { message, created: true };
  }

  async listMessages(chatId: string, opts: { before?: string; after?: string; limit: number }) {
    const list = this.messages.get(chatId) ?? [];
    const inRange = list.filter((m) => (!opts.before || m.id < opts.before) && (!opts.after || m.id > opts.after));
    return inRange.slice(-opts.limit);
  }

  async lastMessage(chatId: string) {
    const list = this.messages.get(chatId) ?? [];
    return list.at(-1) ?? null;
  }
}
