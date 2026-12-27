import { type AttachmentDto, type ChatDto, DELETE_WINDOW_MS, type UploadTicketDto, EDIT_WINDOW_MS, type MessageDto, type SearchResponse } from "@postbox/shared";
import { RateLimiter } from "../auth/rate-limit.js";
import { HttpError } from "../errors.js";
import type { Mailer } from "../mail/mailer.js";
import { inviteEmail } from "../mail/templates.js";
import { newId } from "../ids.js";
import type { Hub } from "../realtime/hub.js";
import { DatabaseStorage, type FileStorage } from "../files/storage.js";
import { type PushService, messagePayload } from "../push/push.js";
import type { Attachment, Chat, Message, Reaction, Report, Store, User } from "../store/types.js";
import { toUserDto } from "./auth.js";

const QUOTE_CHARS = 160;

/** A message as the API shows it. Pass the quoted message and reactions when known. */
export function toAttachmentDto(a: Attachment): AttachmentDto {
  return { id: a.id, name: a.name, contentType: a.contentType, size: a.size, url: `/api/files/${a.id}` };
}

export function toMessageDto(
  m: Message,
  replyTo?: Message | null,
  reactions: Reaction[] = [],
  attachments: Attachment[] = [],
): MessageDto {
  const byEmoji = new Map<string, string[]>();
  for (const r of reactions) byEmoji.set(r.emoji, [...(byEmoji.get(r.emoji) ?? []), r.userId]);
  return {
    replyTo: replyTo
      ? { id: replyTo.id, senderId: replyTo.senderId, body: replyTo.body.slice(0, QUOTE_CHARS), deleted: !!replyTo.deletedAt }
      : null,
    editedAt: m.editedAt?.toISOString() ?? null,
    deleted: !!m.deletedAt,
    attachments: attachments.map(toAttachmentDto),
    reactions: [...byEmoji].map(([emoji, userIds]) => ({ emoji, userIds })),
    id: m.id,
    chatId: m.chatId,
    senderId: m.senderId,
    body: m.body,
    createdAt: m.createdAt.toISOString(),
    clientId: m.clientId,
    kind: m.kind,
  };
}

const WORD = /[\p{L}\p{M}\p{N}]+/gu;

/** The words of a search box, lower-cased, letters and digits only, at most 8. */
export function searchTerms(q: string): string[] {
  return [...new Set((q.toLowerCase().match(WORD) ?? []).map((t) => t.slice(0, 40)))].slice(0, 8);
}

/**
 * Up to ~140 characters of the body around the first match, split into
 * pieces with the matching words marked, so the app can highlight them
 * without handling HTML.
 */
export function snippet(body: string, terms: string[], around = 60): { text: string; match: boolean }[] {
  const words = [...body.matchAll(WORD)];
  const hits = words.filter((w) => terms.some((t) => w[0].toLowerCase().startsWith(t)));
  const first = hits[0]?.index ?? 0;
  let start = Math.max(0, first - around);
  let end = Math.min(body.length, first + around * 1.4);
  // Don't cut words in half.
  if (start > 0) start = words.find((w) => w.index! >= start)?.index ?? start;
  if (end < body.length) {
    const last = words.filter((w) => w.index! + w[0].length <= end).at(-1);
    if (last) end = last.index! + last[0].length;
  }
  const pieces: { text: string; match: boolean }[] = [];
  const push = (text: string, match: boolean) => {
    if (!text) return;
    const prev = pieces.at(-1);
    if (prev && prev.match === match) prev.text += text;
    else pieces.push({ text, match });
  };
  if (start > 0) push("…", false);
  let at = start;
  for (const w of hits) {
    const i = w.index!;
    if (i < start || i + w[0].length > end) continue;
    push(body.slice(at, i), false);
    push(w[0], true);
    at = i + w[0].length;
  }
  push(body.slice(at, end), false);
  if (end < body.length) push("…", false);
  return pieces;
}

/** In a direct chat where either person blocked the other, nobody can send. */
function refuseIfBlocked(me: User, blockers: string[]) {
  if (!blockers.length) return;
  throw new HttpError(
    403,
    blockers.includes(me.id) ? "You blocked this person. Unblock them to send messages." : "You can't send messages in this chat.",
  );
}

/** Checks an image's first bytes against its declared type, so nothing else is served as a picture. */
export function looksLike(contentType: string, b: Uint8Array) {
  const starts = (...sig: number[]) => sig.every((v, i) => b[i] === v);
  switch (contentType) {
    case "image/jpeg":
      return starts(0xff, 0xd8, 0xff);
    case "image/png":
      return starts(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case "image/gif":
      return starts(0x47, 0x49, 0x46, 0x38);
    case "image/webp":
      return starts(0x52, 0x49, 0x46, 0x46) && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
    default:
      return true;
  }
}

export type Recipient = { username: string } | { email: string };

export interface InviteOptions {
  mailer: Mailer;
  appUrl: string;
  /** Where to email a notice of each new report (no message content), if set. */
  reportsTo?: string;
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
  private searchesByUser = new RateLimiter(60, 60 * 1000);
  private reportsByUser = new RateLimiter(10, 60 * 60 * 1000);
  private uploadsByUser = new RateLimiter(60, 60 * 60 * 1000);

  constructor(
    private store: Store,
    private hub: Hub,
    private invites?: InviteOptions,
    private files: FileStorage = new DatabaseStorage(store),
    private push?: PushService,
  ) {}

  /**
   * Notifies people who aren't connected, after the send has been answered.
   * Looks up the chat only if someone actually has a device to notify.
   */
  private async notifyOffline(me: User, members: string[], message: MessageDto) {
    if (!this.push) return;
    try {
      await this.push.notifyLazily(
        members.filter((id) => id !== me.id),
        async () => {
          const chat = await this.store.findChatById(message.chatId);
          return messagePayload(message, me.displayName, { kind: chat?.kind ?? "direct", name: chat?.name ?? null });
        },
      );
    } catch (err) {
      this.invites?.log?.("push failed", err);
    }
  }

  /**
   * Starts a chat with people by @username or email. Emails that have no account
   * yet get an invited user record, so the chat is waiting for them when they
   * first sign in. Asking for a direct chat that already exists returns it.
   */
  async createChat(
    me: User,
    recipients: Recipient[],
    name?: string,
  ): Promise<{ chat: ChatDto; created: boolean }> {
    if (!this.chatsByUser.take(me.id)) throw new HttpError(429, "That's a lot of new chats. Try again later.");
    const users = await this.resolve(me, recipients);
    if (users.length === 0) throw new HttpError(400, "Add at least one person other than yourself.");
    const memberIds = [me.id, ...users.map((u) => u.id)];
    const isDirect = users.length === 1 && !name;

    if (isDirect) {
      const directKey = [...memberIds].sort().join(":");
      const existing = await this.store.findDirectChat(directKey);
      if (existing) return { chat: await this.toChatDto(existing, me.id), created: false };
      await this.checkCanAdd(me, users);
      const chat = await this.store.createChat(
        { id: newId("cht"), kind: "direct", name: null, createdBy: me.id, createdAt: new Date(), directKey },
        memberIds,
      );
      await this.sendInvites(me, users, null);
      return { chat: await this.announce(chat, memberIds, me.id), created: true };
    }

    if (!name) throw new HttpError(400, "Give the group a name.");
    await this.checkCanAdd(me, users);
    const chat = await this.store.createChat(
      { id: newId("cht"), kind: "group", name, createdBy: me.id, createdAt: new Date(), directKey: null },
      memberIds,
    );
    await this.sendInvites(me, users, name);
    return { chat: await this.announce(chat, memberIds, me.id), created: true };
  }

  /** @usernames and emails to users (emails with no account get an invited user), without me or repeats. */
  private async resolve(me: User, recipients: Recipient[]): Promise<User[]> {
    const found = await Promise.all(
      recipients.map(async (r) => {
        if ("email" in r) return this.store.upsertUserByEmail(r.email);
        const user = await this.store.findUserByUsername(r.username);
        if (!user) throw new HttpError(404, `No one on Postbox is called @${r.username}.`);
        return user;
      }),
    );
    return [...new Map(found.filter((u) => u.id !== me.id).map((u) => [u.id, u])).values()];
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
    return this.enrich(messages);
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
    replyToId?: string,
    attachmentIds: string[] = [],
  ): Promise<{ message: MessageDto; created: boolean }> {
    if (!this.sendsByUser.take(me.id)) throw new HttpError(429, "You're sending messages very fast. Wait a moment.");
    // The member list is needed for delivery anyway, so it doubles as the access check.
    const { ids: members, blockers } = await this.store.listMembersForSend(chatId);
    if (!members.includes(me.id)) throw new HttpError(404, "Chat not found.");
    refuseIfBlocked(me, blockers);
    // A quote must point at a message in the same chat (one extra lookup, only when replying).
    const quoted = replyToId ? await this.store.findMessage(chatId, replyToId) : null;
    if (replyToId && (!quoted || quoted.deletedAt)) throw new HttpError(400, "The message you're replying to isn't in this chat.");
    const files = attachmentIds.length ? await this.checkUploads(me, chatId, [...new Set(attachmentIds)], Boolean(clientId)) : [];
    const { message, created } = await this.store.addMessage({
      id: newId("msg"),
      chatId,
      senderId: me.id,
      body,
      clientId: clientId ?? null,
      kind: "user",
      replyToId: replyToId ?? null,
      editedAt: null,
      deletedAt: null,
      createdAt: new Date(),
    });
    if (message.chatId !== chatId) throw new HttpError(409, "That message id was already used in another chat.");
    if (created && files.length) await this.store.attachToMessage(files.map((f) => f.id), message.id, me.id, chatId);
    const attached = files.length ? await this.store.listAttachments([message.id]) : [];
    const dto = toMessageDto(message, quoted, [], attached);
    if (created) {
      this.hub.sendTo(members, { type: "message.created", message: dto });
      void this.notifyOffline(me, members, dto);
    }
    return { message: dto, created };
  }

  /**
   * Files sent with a message must be the sender's own uploads to this chat,
   * finished, and not already sent (a retry with the same clientId may repeat them).
   */
  private async checkUploads(me: User, chatId: string, ids: string[], isRetryable: boolean) {
    const found: Attachment[] = [];
    for (const id of ids) {
      const a = await this.store.findAttachment(id);
      if (!a || a.uploaderId !== me.id || a.chatId !== chatId || (a.messageId && !isRetryable)) {
        throw new HttpError(400, "One of those files isn't yours to send here.");
      }
      if (!a.uploadedAt) {
        if (!(await this.files.hasFile(a))) throw new HttpError(400, `${a.name} hasn't finished uploading.`);
        await this.store.markUploaded(a.id, new Date());
        a.uploadedAt = new Date();
      }
      found.push(a);
    }
    return found;
  }

  /** Starts an upload: records the file and says where the browser should PUT it. */
  async startUpload(me: User, chatId: string, file: { name: string; contentType: string; size: number }): Promise<UploadTicketDto> {
    if (!this.uploadsByUser.take(me.id)) throw new HttpError(429, "That's a lot of files. Try again later.");
    await this.requireMember(chatId, me.id);
    if (file.size > this.files.maxBytes) {
      throw new HttpError(413, `Files can be up to ${Math.round(this.files.maxBytes / 1024 / 1024)} MB.`);
    }
    const a: Attachment = {
      id: newId("att"),
      chatId,
      uploaderId: me.id,
      messageId: null,
      name: file.name,
      contentType: file.contentType,
      size: file.size,
      uploadedAt: null,
      createdAt: new Date(),
    };
    await this.store.createAttachment(a);
    const target = await this.files.uploadTarget(a);
    return { attachmentId: a.id, uploadUrl: target.url, headers: target.headers, maxBytes: this.files.maxBytes };
  }

  /** Built-in storage only: the browser's PUT lands here. */
  async receiveUpload(me: User, attachmentId: string, contentType: string | undefined, bytes: Uint8Array) {
    const a = await this.store.findAttachment(attachmentId);
    if (!a || a.uploaderId !== me.id) throw new HttpError(404, "Upload not found.");
    if (a.uploadedAt) throw new HttpError(409, "That file was already uploaded.");
    if (contentType?.split(";")[0]?.trim() !== a.contentType) throw new HttpError(400, "The file type doesn't match the upload.");
    if (bytes.length !== a.size) throw new HttpError(400, "The file size doesn't match the upload.");
    if (a.contentType.startsWith("image/") && !looksLike(a.contentType, bytes)) throw new HttpError(400, "That isn't a valid image.");
    await this.store.putBlob(a.id, bytes);
    await this.store.markUploaded(a.id, new Date());
  }

  /** A file, for someone in its chat. */
  async fileFor(me: User, attachmentId: string) {
    const a = await this.store.findAttachment(attachmentId);
    // Before it's sent, only the uploader sees it (for previews); after, everyone in the chat.
    if (!a || !a.uploadedAt || (a.messageId ? !(await this.store.isMember(a.chatId, me.id)) : a.uploaderId !== me.id)) {
      throw new HttpError(404, "File not found.");
    }
    const body = await this.files.download(a);
    if (!body) throw new HttpError(404, "File not found.");
    return { attachment: a, body };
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
    return { messages: await this.enrich(page), hasMore };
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

  /** Adds quotes and reactions to a page of messages: one query each per chat, not per message. */
  private async enrich(messages: Message[]): Promise<MessageDto[]> {
    if (!messages.length) return [];
    const quotedIds = new Map<string, Set<string>>();
    for (const m of messages) {
      if (!m.replyToId) continue;
      const set = quotedIds.get(m.chatId) ?? new Set<string>();
      set.add(m.replyToId);
      quotedIds.set(m.chatId, set);
    }
    const quoted = new Map<string, Message>();
    for (const [chatId, ids] of quotedIds) {
      for (const q of await this.store.findMessagesByIds(chatId, [...ids])) quoted.set(q.id, q);
    }
    const ids = messages.map((m) => m.id);
    const [reactions, files] = await Promise.all([this.store.listReactions(ids), this.store.listAttachments(ids)]);
    const byMessage = new Map<string, Reaction[]>();
    for (const r of reactions) byMessage.set(r.messageId, [...(byMessage.get(r.messageId) ?? []), r]);
    const filesOf = new Map<string, Attachment[]>();
    for (const f of files) filesOf.set(f.messageId!, [...(filesOf.get(f.messageId!) ?? []), f]);
    return messages.map((m) =>
      toMessageDto(m, m.replyToId ? (quoted.get(m.replyToId) ?? null) : null, byMessage.get(m.id), filesOf.get(m.id)),
    );
  }

  /** Sets or clears your reaction on a message and tells the chat. */
  async react(me: User, chatId: string, messageId: string, emoji: string | null) {
    const { ids: members, blockers } = await this.store.listMembersForSend(chatId);
    if (!members.includes(me.id)) throw new HttpError(404, "Chat not found.");
    const message = await this.store.findMessage(chatId, messageId);
    if (!message || message.kind === "system" || message.deletedAt) throw new HttpError(404, "Message not found.");
    refuseIfBlocked(me, blockers);
    if (!this.receiptsByUser.take(me.id)) throw new HttpError(429, "Too many updates. Wait a moment.");
    await this.store.setReaction(messageId, me.id, emoji);
    const { reactions } = toMessageDto(message, null, await this.store.listReactions([messageId]));
    this.hub.sendTo(members, { type: "reactions.updated", chatId, messageId, reactions });
    return reactions;
  }

  // ---- Blocking and who can message you (day 25) ----

  /**
   * New chats and group adds respect blocks and the "contacts only" setting.
   * The error is the same for both, so it doesn't reveal that someone blocked you.
   */
  private async checkCanAdd(me: User, people: User[]) {
    let contacts: Set<string> | null = null;
    for (const person of people) {
      const b = await this.store.blocksBetween(me.id, person.id);
      if (b.aBlockedB) throw new HttpError(403, `You blocked ${person.displayName}. Unblock them first.`);
      let allowed = !b.bBlockedA;
      if (allowed && person.whoCanMessage === "contacts") {
        contacts ??= new Set(await this.store.listContactIds(me.id));
        allowed = contacts.has(person.id);
      }
      if (!allowed) {
        throw new HttpError(403, `${person.username ? `@${person.username}` : person.displayName} only accepts new chats from people they already talk to.`);
      }
    }
  }

  /** Block or unblock someone. Your direct chat with them updates live for both of you. */
  async setBlock(me: User, userId: string, on: boolean) {
    if (userId === me.id) throw new HttpError(400, "You can't block yourself.");
    const [target] = await this.store.findUsersByIds([userId]);
    if (!target) throw new HttpError(404, "No such person.");
    await this.store.setBlock(me.id, userId, on);
    const direct = await this.store.findDirectChat([me.id, userId].sort().join(":"));
    if (direct) {
      for (const id of [me.id, userId]) this.hub.sendTo([id], { type: "chat.updated", chat: await this.toChatDto(direct, id) });
    }
  }

  async listBlocked(me: User) {
    return (await this.store.listBlocked(me.id)).map((u) => toUserDto(u, me.id));
  }

  /** Report someone. Copies their latest messages in that chat as evidence, and blocks them unless told not to. */
  async report(me: User, body: { userId: string; chatId?: string; reason: Report["reason"]; note?: string; block: boolean }) {
    if (!this.reportsByUser.take(me.id)) throw new HttpError(429, "Too many reports. Try again later.");
    if (body.userId === me.id) throw new HttpError(400, "You can't report yourself.");
    const [target] = await this.store.findUsersByIds([body.userId]);
    if (!target) throw new HttpError(404, "No such person.");
    let evidence: Report["evidence"] = [];
    if (body.chatId) {
      const members = await this.membersIncluding(body.chatId, me.id);
      if (!members.includes(target.id)) throw new HttpError(400, "That person isn't in this chat.");
      const recent = await this.store.listMessages(body.chatId, { limit: 100 });
      evidence = recent
        .filter((m) => m.senderId === target.id && m.kind === "user" && !m.deletedAt)
        .slice(-10)
        .map((m) => ({ id: m.id, body: m.body, createdAt: m.createdAt.toISOString() }));
    }
    const report: Report = {
      id: newId("rpt"),
      reporterId: me.id,
      reportedId: target.id,
      chatId: body.chatId ?? null,
      reason: body.reason,
      note: body.note || null,
      evidence,
      createdAt: new Date(),
    };
    await this.store.addReport(report);
    if (body.block) await this.setBlock(me, target.id, true);
    if (this.invites?.reportsTo) {
      // A notice only: who and why. The copied messages stay in the database.
      await this.invites.mailer
        .send({
          to: this.invites.reportsTo,
          subject: `Postbox report: ${report.reason}`,
          text: `Report ${report.id}\nReported user: ${target.id} (${target.username ? `@${target.username}` : "no username"})\nReason: ${report.reason}\nMessages copied: ${evidence.length}\n\nLook it up in the reports table.`,
        })
        .catch((err) => this.invites?.log?.("report email failed", err));
    }
    return report;
  }

  /** Searches the caller's chats, newest first, with the matching words marked in a snippet. */
  async search(me: User, query: { q: string; chatId?: string; before?: string; limit: number }): Promise<SearchResponse> {
    if (!this.searchesByUser.take(me.id)) throw new HttpError(429, "Too many searches. Wait a moment.");
    const terms = searchTerms(query.q);
    if (!terms.length) return { results: [], hasMore: false };
    if (query.chatId) await this.requireMember(query.chatId, me.id);
    const rows = await this.store.searchMessages(me.id, terms, { chatId: query.chatId, before: query.before, limit: query.limit + 1 });
    const page = rows.slice(0, query.limit);
    const titles = new Map<string, string>();
    for (const chatId of new Set(page.map((m) => m.chatId))) {
      const chat = await this.store.findChatById(chatId);
      if (chat) titles.set(chatId, (await this.toChatDto(chat, me.id)).title);
    }
    return {
      results: page.map((m) => ({ message: toMessageDto(m), chatTitle: titles.get(m.chatId) ?? "Chat", snippet: snippet(m.body, terms) })),
      hasMore: rows.length > query.limit,
    };
  }

  /** Edit your own message within EDIT_WINDOW_MS of sending it. */
  async editMessage(me: User, chatId: string, messageId: string, body: string, now = new Date()) {
    const { members, message } = await this.ownMessage(me, chatId, messageId);
    if (now.getTime() - message.createdAt.getTime() > EDIT_WINDOW_MS) {
      throw new HttpError(403, "Messages can only be edited for 15 minutes after sending.");
    }
    if (message.body === body) return (await this.enrich([message]))[0]!;
    const updated = await this.store.updateMessage(chatId, messageId, { body, editedAt: now });
    return this.announceChange(members, updated!);
  }

  /** Delete your own message for everyone within DELETE_WINDOW_MS of sending it. */
  async deleteMessage(me: User, chatId: string, messageId: string, now = new Date()) {
    const { members, message } = await this.ownMessage(me, chatId, messageId);
    if (now.getTime() - message.createdAt.getTime() > DELETE_WINDOW_MS) {
      throw new HttpError(403, "Messages can only be deleted for everyone within an hour of sending.");
    }
    const updated = await this.store.updateMessage(chatId, messageId, { deletedAt: now });
    for (const a of await this.store.deleteAttachmentsOf(messageId)) {
      await this.files.remove(a).catch((err) => this.invites?.log?.("could not remove a file", err));
    }
    return this.announceChange(members, updated!);
  }

  private async ownMessage(me: User, chatId: string, messageId: string) {
    if (!this.sendsByUser.take(me.id)) throw new HttpError(429, "You're changing messages very fast. Wait a moment.");
    const members = await this.membersIncluding(chatId, me.id);
    const message = await this.store.findMessage(chatId, messageId);
    if (!message || message.kind === "system") throw new HttpError(404, "Message not found.");
    if (message.senderId !== me.id) throw new HttpError(403, "You can only change your own messages.");
    if (message.deletedAt) throw new HttpError(409, "That message was deleted.");
    return { members, message };
  }

  private async announceChange(members: string[], message: Message) {
    const [dto] = await this.enrich([message]);
    this.hub.sendTo(members, { type: "message.updated", message: dto! });
    return dto!;
  }

  // ---- Group admin (day 21) ----

  /** The group and its roster, if `me` is in it (and an admin, when asked). */
  private async group(me: User, chatId: string, needAdmin: boolean) {
    const chat = await this.store.findChatById(chatId);
    const roster = chat ? await this.store.listMembers(chatId) : [];
    const mine = roster.find((m) => m.userId === me.id);
    if (!chat || !mine) throw new HttpError(404, "Chat not found.");
    if (chat.kind !== "group") throw new HttpError(400, "Only groups have members to manage.");
    if (needAdmin && mine.role !== "admin") throw new HttpError(403, "Only group admins can do that.");
    return { chat, roster };
  }

  /** Saves a "system" message describing what happened, and delivers it. */
  private async systemMessage(chat: Chat, actor: User, body: string, to: string[]) {
    const { message } = await this.store.addMessage({
      id: newId("msg"),
      chatId: chat.id,
      senderId: actor.id,
      body,
      clientId: null,
      kind: "system",
      replyToId: null,
      editedAt: null,
      deletedAt: null,
      createdAt: new Date(),
    });
    this.hub.sendTo(to, { type: "message.created", message: toMessageDto(message) });
  }

  /** Sends each member their own view of the chat. */
  private async broadcastChat(chat: Chat, memberIds: string[], type: "chat.updated" | "chat.created" = "chat.updated") {
    for (const id of memberIds) this.hub.sendTo([id], { type, chat: await this.toChatDto(chat, id) });
  }

  private names(users: User[]) {
    const n = users.map((u) => u.displayName);
    return n.length <= 2 ? n.join(" and ") : `${n.slice(0, -1).join(", ")} and ${n.at(-1)}`;
  }

  async addPeople(me: User, chatId: string, recipients: Recipient[]): Promise<ChatDto> {
    const { chat, roster } = await this.group(me, chatId, true);
    const users = await this.resolve(me, recipients);
    const already = new Set(roster.map((m) => m.userId));
    await this.checkCanAdd(me, users.filter((u) => !already.has(u.id)));
    const addedIds = new Set(await this.store.addMembers(chatId, users.map((u) => u.id)));
    const added = users.filter((u) => addedIds.has(u.id));
    if (!added.length) return this.toChatDto(chat, me.id);
    await this.sendInvites(me, added, chat.name);
    const before = roster.map((m) => m.userId);
    await this.broadcastChat(chat, before);
    await this.broadcastChat(chat, [...addedIds], "chat.created");
    await this.systemMessage(chat, me, `${me.displayName} added ${this.names(added)}`, [...before, ...addedIds]);
    return this.toChatDto(chat, me.id);
  }

  async removePerson(me: User, chatId: string, userId: string): Promise<ChatDto> {
    if (userId === me.id) throw new HttpError(400, "To leave the group, use Leave.");
    const { chat, roster } = await this.group(me, chatId, true);
    if (!roster.some((m) => m.userId === userId)) throw new HttpError(404, "That person isn't in this group.");
    const target = await this.store.findUserById(userId);
    await this.store.removeMember(chatId, userId);
    this.hub.sendTo([userId], { type: "chat.removed", chatId });
    const remaining = roster.map((m) => m.userId).filter((id) => id !== userId);
    await this.broadcastChat(chat, remaining);
    await this.systemMessage(chat, me, `${me.displayName} removed ${target?.displayName ?? "someone"}`, remaining);
    return this.toChatDto(chat, me.id);
  }

  async leave(me: User, chatId: string): Promise<void> {
    const { chat, roster } = await this.group(me, chatId, false);
    await this.store.removeMember(chatId, me.id);
    const remaining = roster.filter((m) => m.userId !== me.id);
    // A group never ends up without an admin: the longest-standing member takes over.
    if (remaining.length && !remaining.some((m) => m.role === "admin")) {
      await this.store.setRole(chatId, remaining[0]!.userId, "admin");
    }
    this.hub.sendTo([me.id], { type: "chat.removed", chatId }); // my other devices
    const ids = remaining.map((m) => m.userId);
    await this.broadcastChat(chat, ids);
    await this.systemMessage(chat, me, `${me.displayName} left`, ids);
  }

  async rename(me: User, chatId: string, name: string): Promise<ChatDto> {
    const { chat, roster } = await this.group(me, chatId, true);
    if (chat.name === name) return this.toChatDto(chat, me.id);
    const renamed = await this.store.renameChat(chatId, name);
    const ids = roster.map((m) => m.userId);
    await this.broadcastChat(renamed, ids);
    await this.systemMessage(renamed, me, `${me.displayName} renamed the group to "${name}"`, ids);
    return this.toChatDto(renamed, me.id);
  }

  async setRole(me: User, chatId: string, userId: string, role: "admin" | "member"): Promise<ChatDto> {
    const { chat, roster } = await this.group(me, chatId, true);
    const target = roster.find((m) => m.userId === userId);
    if (!target) throw new HttpError(404, "That person isn't in this group.");
    if (target.role === role) return this.toChatDto(chat, me.id);
    if (role === "member" && roster.filter((m) => m.role === "admin").length === 1) {
      throw new HttpError(400, "A group needs at least one admin. Make someone else an admin first.");
    }
    await this.store.setRole(chatId, userId, role);
    const user = await this.store.findUserById(userId);
    const ids = roster.map((m) => m.userId);
    await this.broadcastChat(chat, ids);
    const who = userId === me.id ? "themselves" : (user?.displayName ?? "someone");
    await this.systemMessage(chat, me, role === "admin" ? `${me.displayName} made ${who} an admin` : `${me.displayName} removed ${who} as admin`, ids);
    return this.toChatDto(chat, me.id);
  }

  private async announce(chat: Chat, memberIds: string[], viewerId: string): Promise<ChatDto> {
    for (const id of memberIds) {
      this.hub.sendTo([id], { type: "chat.created", chat: await this.toChatDto(chat, id) });
    }
    return this.toChatDto(chat, viewerId);
  }

  private async toChatDto(chat: Chat, viewerId: string): Promise<ChatDto> {
    const roster = await this.store.listMembers(chat.id);
    const byId = new Map((await this.store.findUsersByIds(roster.map((m) => m.userId))).map((u) => [u.id, u]));
    const members = roster.map((m) => byId.get(m.userId)).filter((u): u is User => Boolean(u));
    const last = await this.store.lastMessage(chat.id);
    const receipts = await this.store.listReceipts(chat.id);
    const other = members.find((m) => m.id !== viewerId);
    const title = chat.kind === "group" ? (chat.name ?? "Group") : (other?.displayName ?? "Chat");
    const block = chat.kind === "direct" && other ? await this.store.blocksBetween(viewerId, other.id) : null;
    return {
      blockedByYou: block?.aBlockedB ?? false,
      canSend: !(block?.aBlockedB || block?.bBlockedA),
      id: chat.id,
      kind: chat.kind,
      title,
      members: members.map((m) => toUserDto(m, viewerId)),
      lastMessage: last ? toMessageDto(last) : null,
      createdAt: chat.createdAt.toISOString(),
      receipts,
      unreadCount: await this.store.countUnread(chat.id, viewerId, receipts.find((r) => r.userId === viewerId)?.readUpTo ?? null),
      admins: chat.kind === "group" ? roster.filter((m) => m.role === "admin").map((m) => m.userId) : [],
    };
  }
}
