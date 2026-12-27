import { and, asc, count, desc, eq, getTableColumns, gt, inArray, isNotNull, isNull, lt, ne, or, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../db/schema.js";
import { newId } from "../ids.js";
import type { Attachment, Chat, PushSubscription, LoginCode, Message, Receipt, Report, Session, Store, User } from "./types.js";

const { users, loginCodes, chats, chatMembers, messages, sessions, messageReactions, blocks, reports, attachments, attachmentBlobs, pushSubscriptions } =
  schema;

/** Works with any Drizzle Postgres driver: node-postgres in production, PGlite locally and in tests. */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export class PostgresStore implements Store {
  constructor(private db: Database) {}

  async findUserByEmail(email: string) {
    const [row] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    return row ?? null;
  }

  async ping() {
    await this.db.execute(sql`select 1`);
  }

  async findUserById(id: string) {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  async upsertUserByEmail(email: string): Promise<User> {
    // Insert-if-missing is race safe: two requests inviting the same email get one row.
    const [created] = await this.db
      .insert(users)
      .values({ id: newId("usr"), email, username: null, displayName: email.split("@")[0] ?? email, joinedAt: null })
      .onConflictDoNothing({ target: users.email })
      .returning();
    return created ?? (await this.findUserByEmail(email))!;
  }

  async markJoined(userId: string, at: Date) {
    const [row] = await this.db
      .update(users)
      .set({ joinedAt: sql`coalesce(${users.joinedAt}, ${at.toISOString()}::timestamptz)` })
      .where(eq(users.id, userId))
      .returning();
    if (!row) throw new Error(`No user ${userId}`);
    return row;
  }

  async updateDisplayName(userId: string, displayName: string) {
    const [row] = await this.db.update(users).set({ displayName }).where(eq(users.id, userId)).returning();
    if (!row) throw new Error(`No user ${userId}`);
    return row;
  }

  async findUserByUsername(username: string) {
    const [row] = await this.db.select().from(users).where(eq(users.username, username)).limit(1);
    return row ?? null;
  }

  async setLastSeen(userId: string, at: Date) {
    await this.db.update(users).set({ lastSeenAt: at }).where(eq(users.id, userId));
  }

  async setWhoCanMessage(userId: string, value: User["whoCanMessage"]) {
    const [row] = await this.db.update(users).set({ whoCanMessage: value }).where(eq(users.id, userId)).returning();
    if (!row) throw new Error(`No user ${userId}`);
    return row;
  }

  async setBlock(blockerId: string, blockedId: string, on: boolean) {
    if (on) await this.db.insert(blocks).values({ blockerId, blockedId }).onConflictDoNothing();
    else await this.db.delete(blocks).where(and(eq(blocks.blockerId, blockerId), eq(blocks.blockedId, blockedId)));
  }

  async listBlocked(blockerId: string) {
    const rows = await this.db
      .select(getTableColumns(users))
      .from(blocks)
      .innerJoin(users, eq(users.id, blocks.blockedId))
      .where(eq(blocks.blockerId, blockerId))
      .orderBy(desc(blocks.createdAt));
    return rows;
  }

  async listMembersForSend(chatId: string) {
    // The block check only runs for direct chats; groups aren't affected by blocks.
    const rows = await this.db
      .select({
        userId: chatMembers.userId,
        blocks: sql<boolean>`case when ${chats.kind} = 'direct' then exists (
          select 1 from ${blocks} b join ${chatMembers} o on o.chat_id = ${chatMembers.chatId} and o.user_id = b.blocked_id
          where b.blocker_id = ${chatMembers.userId}) else false end`,
      })
      .from(chatMembers)
      .innerJoin(chats, eq(chats.id, chatMembers.chatId))
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.userId));
    return { ids: rows.map((r) => r.userId), blockers: rows.filter((r) => r.blocks).map((r) => r.userId) };
  }

  async savePushSubscription(sub: PushSubscription) {
    await this.db
      .insert(pushSubscriptions)
      .values(sub)
      .onConflictDoUpdate({ target: pushSubscriptions.endpoint, set: { userId: sub.userId, p256dh: sub.p256dh, auth: sub.auth } });
  }

  async deletePushSubscription(endpoint: string, userId?: string) {
    await this.db
      .delete(pushSubscriptions)
      .where(and(eq(pushSubscriptions.endpoint, endpoint), userId ? eq(pushSubscriptions.userId, userId) : undefined));
  }

  async listPushSubscriptions(userIds: string[]) {
    if (!userIds.length) return [];
    return this.db
      .select({ endpoint: pushSubscriptions.endpoint, userId: pushSubscriptions.userId, p256dh: pushSubscriptions.p256dh, auth: pushSubscriptions.auth })
      .from(pushSubscriptions)
      .where(inArray(pushSubscriptions.userId, userIds));
  }

  async createAttachment(a: Attachment) {
    await this.db.insert(attachments).values(a);
  }

  async findAttachment(id: string) {
    const [row] = await this.db.select().from(attachments).where(eq(attachments.id, id));
    return row ?? null;
  }

  async markUploaded(id: string, at: Date) {
    await this.db.update(attachments).set({ uploadedAt: at }).where(eq(attachments.id, id));
  }

  async attachToMessage(ids: string[], messageId: string, uploaderId: string, chatId: string) {
    if (!ids.length) return 0;
    const rows = await this.db
      .update(attachments)
      .set({ messageId })
      .where(
        and(
          inArray(attachments.id, ids),
          eq(attachments.uploaderId, uploaderId),
          eq(attachments.chatId, chatId),
          isNotNull(attachments.uploadedAt),
          isNull(attachments.messageId),
        ),
      )
      .returning({ id: attachments.id });
    return rows.length;
  }

  async listAttachments(messageIds: string[]) {
    if (!messageIds.length) return [];
    return this.db.select().from(attachments).where(inArray(attachments.messageId, messageIds)).orderBy(asc(attachments.id));
  }

  async deleteAttachmentsOf(messageId: string) {
    return this.db.delete(attachments).where(eq(attachments.messageId, messageId)).returning();
  }

  async putBlob(attachmentId: string, data: Uint8Array) {
    await this.db.insert(attachmentBlobs).values({ attachmentId, data }).onConflictDoUpdate({ target: attachmentBlobs.attachmentId, set: { data } });
  }

  async getBlob(attachmentId: string) {
    const [row] = await this.db.select({ data: attachmentBlobs.data }).from(attachmentBlobs).where(eq(attachmentBlobs.attachmentId, attachmentId));
    return row ? new Uint8Array(row.data) : null;
  }

  async listBlockerIds(blockedId: string) {
    const rows = await this.db.select({ id: blocks.blockerId }).from(blocks).where(eq(blocks.blockedId, blockedId));
    return rows.map((r) => r.id);
  }

  async blocksBetween(a: string, b: string) {
    const rows = await this.db
      .select({ blockerId: blocks.blockerId })
      .from(blocks)
      .where(or(and(eq(blocks.blockerId, a), eq(blocks.blockedId, b)), and(eq(blocks.blockerId, b), eq(blocks.blockedId, a))));
    return { aBlockedB: rows.some((r) => r.blockerId === a), bBlockedA: rows.some((r) => r.blockerId === b) };
  }

  async addReport(report: Report) {
    await this.db.insert(reports).values(report);
  }

  async listReports(limit: number) {
    return this.db.select().from(reports).orderBy(desc(reports.createdAt)).limit(limit);
  }

  async setEmailDigest(userId: string, value: User["emailDigest"]) {
    const [row] = await this.db.update(users).set({ emailDigest: value }).where(eq(users.id, userId)).returning();
    if (!row) throw new Error(`No user ${userId}`);
    return row;
  }

  async listDigestCandidates(awayBefore: Date, limit: number) {
    return this.db
      .select()
      .from(users)
      .where(
        and(
          isNotNull(users.joinedAt),
          ne(users.emailDigest, "off"),
          or(isNull(users.lastSeenAt), lt(users.lastSeenAt, awayBefore)),
        ),
      )
      .orderBy(asc(users.lastDigestAt))
      .limit(limit);
  }

  async unreadForDigest(userId: string, after: string | null, limit: number) {
    const rows = await this.db
      .select({ message: messages })
      .from(messages)
      .innerJoin(chatMembers, and(eq(chatMembers.chatId, messages.chatId), eq(chatMembers.userId, userId)))
      .where(
        and(
          ne(messages.senderId, userId),
          sql`${messages.id} collate "C" > coalesce(${chatMembers.readUpTo}, '') collate "C"`,
          after ? sql`${messages.id} collate "C" > ${after} collate "C"` : undefined,
        ),
      )
      .orderBy(asc(messages.id))
      .limit(limit);
    return rows.map((r) => r.message);
  }

  async claimDigest(userId: string, at: Date, notBefore: Date, upTo: string) {
    const rows = await this.db
      .update(users)
      .set({
        lastDigestAt: at,
        digestedUpTo: sql`greatest(coalesce(${users.digestedUpTo}, '') collate "C", ${upTo} collate "C")`,
      })
      .where(and(eq(users.id, userId), or(isNull(users.lastDigestAt), lt(users.lastDigestAt, notBefore))))
      .returning({ id: users.id });
    return rows.length > 0;
  }

  async findUsersByIds(ids: string[]) {
    if (!ids.length) return [];
    return this.db.select().from(users).where(inArray(users.id, ids));
  }

  async setUsername(userId: string, username: string) {
    try {
      const [row] = await this.db.update(users).set({ username }).where(eq(users.id, userId)).returning();
      if (!row) throw new Error(`No user ${userId}`);
      return row;
    } catch (err) {
      // The unique index settles races: if someone else got it first, report "taken".
      if (isUniqueViolation(err)) return null;
      throw err;
    }
  }

  async createSession(session: Session) {
    const [row] = await this.db.insert(sessions).values(session).returning();
    return row!;
  }

  async findSessionByTokenHash(tokenHash: string) {
    const [row] = await this.db.select().from(sessions).where(eq(sessions.tokenHash, tokenHash)).limit(1);
    return row ?? null;
  }

  async findSessionWithUser(tokenHash: string) {
    const [row] = await this.db
      .select({ session: sessions, user: users })
      .from(sessions)
      .innerJoin(users, eq(users.id, sessions.userId))
      .where(eq(sessions.tokenHash, tokenHash))
      .limit(1);
    return row ?? null;
  }

  async touchSession(id: string, at: Date) {
    await this.db.update(sessions).set({ lastSeenAt: at }).where(eq(sessions.id, id));
  }

  async deleteSession(id: string) {
    await this.db.delete(sessions).where(eq(sessions.id, id));
  }

  async deleteSessionsForUser(userId: string) {
    const rows = await this.db.delete(sessions).where(eq(sessions.userId, userId)).returning({ id: sessions.id });
    return rows.map((r) => r.id);
  }

  async listSessionsForUser(userId: string) {
    return this.db.select().from(sessions).where(eq(sessions.userId, userId)).orderBy(desc(sessions.lastSeenAt));
  }

  async listContactIds(userId: string) {
    const mine = this.db.select({ chatId: chatMembers.chatId }).from(chatMembers).where(eq(chatMembers.userId, userId));
    const rows = await this.db
      .selectDistinct({ userId: chatMembers.userId })
      .from(chatMembers)
      .where(inArray(chatMembers.chatId, mine));
    return [...new Set([userId, ...rows.map((r) => r.userId)])];
  }

  async saveLoginCode(code: LoginCode) {
    await this.db
      .insert(loginCodes)
      .values(code)
      .onConflictDoUpdate({
        target: loginCodes.email,
        set: { codeHash: code.codeHash, expiresAt: code.expiresAt, attempts: code.attempts },
      });
  }

  async getLoginCode(email: string) {
    const [row] = await this.db.select().from(loginCodes).where(eq(loginCodes.email, email)).limit(1);
    return row ?? null;
  }

  async bumpLoginCodeAttempts(email: string) {
    await this.db
      .update(loginCodes)
      .set({ attempts: sql`${loginCodes.attempts} + 1` })
      .where(eq(loginCodes.email, email));
  }

  async deleteLoginCode(email: string) {
    await this.db.delete(loginCodes).where(eq(loginCodes.email, email));
  }

  async createChat(chat: Chat, memberIds: string[]): Promise<Chat> {
    return this.db.transaction(async (tx) => {
      const [row] = await tx.insert(chats).values(chat).onConflictDoNothing({ target: chats.directKey }).returning();
      if (!row) {
        // Someone created the same direct chat a moment ago; use theirs.
        const [existing] = await tx.select().from(chats).where(eq(chats.directKey, chat.directKey!)).limit(1);
        return existing!;
      }
      await tx.insert(chatMembers).values(
        memberIds.map((userId) => ({ chatId: row.id, userId, role: userId === chat.createdBy ? ("admin" as const) : ("member" as const) })),
      );
      return row;
    });
  }

  async listMembers(chatId: string) {
    return this.db
      .select({ userId: chatMembers.userId, role: chatMembers.role })
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.userId));
  }

  async addMembers(chatId: string, userIds: string[]) {
    if (!userIds.length) return [];
    const rows = await this.db
      .insert(chatMembers)
      .values(userIds.map((userId) => ({ chatId, userId })))
      .onConflictDoNothing()
      .returning({ userId: chatMembers.userId });
    return rows.map((r) => r.userId);
  }

  async removeMember(chatId: string, userId: string) {
    await this.db.delete(chatMembers).where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.userId, userId)));
  }

  async setRole(chatId: string, userId: string, role: "admin" | "member") {
    await this.db.update(chatMembers).set({ role }).where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.userId, userId)));
  }

  async renameChat(chatId: string, name: string) {
    const [row] = await this.db.update(chats).set({ name }).where(eq(chats.id, chatId)).returning();
    if (!row) throw new Error(`No chat ${chatId}`);
    return row;
  }

  async findDirectChat(directKey: string) {
    const [row] = await this.db.select().from(chats).where(eq(chats.directKey, directKey)).limit(1);
    return row ?? null;
  }

  async findChatById(id: string) {
    const [row] = await this.db.select().from(chats).where(eq(chats.id, id)).limit(1);
    return row ?? null;
  }

  async listChatsForUser(userId: string) {
    const rows = await this.db
      .select({ chat: chats })
      .from(chatMembers)
      .innerJoin(chats, eq(chats.id, chatMembers.chatId))
      .where(eq(chatMembers.userId, userId))
      .orderBy(asc(chats.id));
    return rows.map((r) => r.chat);
  }

  async listMemberIds(chatId: string) {
    const rows = await this.db
      .select({ userId: chatMembers.userId })
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.userId));
    return rows.map((r) => r.userId);
  }

  async isMember(chatId: string, userId: string) {
    const rows = await this.db
      .select({ userId: chatMembers.userId })
      .from(chatMembers)
      .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.userId, userId)))
      .limit(1);
    return rows.length > 0;
  }

  async listReceipts(chatId: string): Promise<Receipt[]> {
    return this.db
      .select({ userId: chatMembers.userId, deliveredUpTo: chatMembers.deliveredUpTo, readUpTo: chatMembers.readUpTo })
      .from(chatMembers)
      .where(eq(chatMembers.chatId, chatId))
      .orderBy(asc(chatMembers.joinedAt), asc(chatMembers.userId));
  }

  async advanceReceipt(chatId: string, userId: string, upTo: { delivered?: string; read?: string }): Promise<Receipt> {
    // GREATEST in one UPDATE keeps cursors monotonic even under concurrent requests.
    // COLLATE "C" compares ids byte by byte, which is how they're designed to sort.
    const read = upTo.read
      ? sql`greatest(coalesce(${chatMembers.readUpTo}, '') collate "C", ${upTo.read} collate "C")`
      : sql`${chatMembers.readUpTo}`;
    const delivered = sql`nullif(greatest(coalesce(${chatMembers.deliveredUpTo}, '') collate "C", ${upTo.delivered ?? ""} collate "C", ${upTo.read ?? ""} collate "C"), '')`;
    const [row] = await this.db
      .update(chatMembers)
      .set({ readUpTo: read, deliveredUpTo: delivered })
      .where(and(eq(chatMembers.chatId, chatId), eq(chatMembers.userId, userId)))
      .returning({ userId: chatMembers.userId, deliveredUpTo: chatMembers.deliveredUpTo, readUpTo: chatMembers.readUpTo });
    if (!row) throw new Error(`${userId} is not in ${chatId}`);
    return row;
  }

  async countUnread(chatId: string, userId: string, readUpTo: string | null) {
    const conditions = [eq(messages.chatId, chatId), ne(messages.senderId, userId)];
    if (readUpTo) conditions.push(gt(messages.id, readUpTo));
    const [row] = await this.db.select({ n: count() }).from(messages).where(and(...conditions));
    return Number(row?.n ?? 0);
  }

  async listMessagesSince(userId: string, since: string | undefined, limit: number) {
    const mine = this.db.select({ chatId: chatMembers.chatId }).from(chatMembers).where(eq(chatMembers.userId, userId));
    if (since) {
      return this.db
        .select()
        .from(messages)
        .where(and(inArray(messages.chatId, mine), gt(messages.id, since)))
        .orderBy(asc(messages.id))
        .limit(limit);
    }
    const rows = await this.db
      .select()
      .from(messages)
      .where(inArray(messages.chatId, mine))
      .orderBy(desc(messages.id))
      .limit(limit);
    return rows.reverse();
  }

  async findMessagesByIds(chatId: string, ids: string[]) {
    if (!ids.length) return [];
    return this.db.select().from(messages).where(and(eq(messages.chatId, chatId), inArray(messages.id, ids)));
  }

  async setReaction(messageId: string, userId: string, emoji: string | null) {
    if (!emoji) {
      await this.db.delete(messageReactions).where(and(eq(messageReactions.messageId, messageId), eq(messageReactions.userId, userId)));
      return;
    }
    await this.db
      .insert(messageReactions)
      .values({ messageId, userId, emoji })
      .onConflictDoUpdate({ target: [messageReactions.messageId, messageReactions.userId], set: { emoji, createdAt: new Date() } });
  }

  async listReactions(messageIds: string[]) {
    if (!messageIds.length) return [];
    return this.db
      .select({ messageId: messageReactions.messageId, userId: messageReactions.userId, emoji: messageReactions.emoji })
      .from(messageReactions)
      .where(inArray(messageReactions.messageId, messageIds))
      .orderBy(asc(messageReactions.createdAt));
  }

  async searchMessages(userId: string, terms: string[], opts: { chatId?: string; before?: string; limit: number }) {
    // Terms are letters and digits only (the service strips everything else),
    // so they can't carry tsquery syntax. Each one matches as a word prefix.
    const query = terms.map((t) => `${t}:*`).join(" & ");
    return this.db
      .select(getTableColumns(messages))
      .from(messages)
      .innerJoin(chatMembers, and(eq(chatMembers.chatId, messages.chatId), eq(chatMembers.userId, userId)))
      .where(
        and(
          sql`"messages"."search" @@ to_tsquery('simple', ${query})`,
          eq(messages.kind, "user"),
          isNull(messages.deletedAt),
          opts.chatId ? eq(messages.chatId, opts.chatId) : undefined,
          opts.before ? lt(messages.id, opts.before) : undefined,
        ),
      )
      .orderBy(desc(messages.id))
      .limit(opts.limit);
  }

  async updateMessage(chatId: string, messageId: string, change: { body: string; editedAt: Date } | { deletedAt: Date }) {
    const set = "deletedAt" in change ? { body: "", deletedAt: change.deletedAt } : change;
    const [row] = await this.db
      .update(messages)
      .set(set)
      .where(and(eq(messages.chatId, chatId), eq(messages.id, messageId)))
      .returning();
    if (row && "deletedAt" in change) await this.db.delete(messageReactions).where(eq(messageReactions.messageId, messageId));
    return row ?? null;
  }

  async findMessage(chatId: string, messageId: string) {
    const [row] = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.chatId, chatId), eq(messages.id, messageId)))
      .limit(1);
    return row ?? null;
  }

  async addMessage(message: Message) {
    const [row] = await this.db
      .insert(messages)
      .values(message)
      .onConflictDoNothing({ target: [messages.senderId, messages.clientId] })
      .returning();
    if (row) return { message: row, created: true };
    // Same sender and clientId already saved: this is a retry, return the original.
    const [existing] = await this.db
      .select()
      .from(messages)
      .where(and(eq(messages.senderId, message.senderId), eq(messages.clientId, message.clientId!)))
      .limit(1);
    return { message: existing!, created: false };
  }

  async listMessages(chatId: string, opts: { before?: string; after?: string; limit: number }) {
    const where = and(
      eq(messages.chatId, chatId),
      opts.before ? lt(messages.id, opts.before) : undefined,
      opts.after ? gt(messages.id, opts.after) : undefined,
    );
    // Take the newest `limit` messages, then return them oldest first.
    const rows = await this.db.select().from(messages).where(where).orderBy(desc(messages.id)).limit(opts.limit);
    return rows.reverse();
  }

  async lastMessage(chatId: string) {
    const [row] = await this.db
      .select()
      .from(messages)
      .where(eq(messages.chatId, chatId))
      .orderBy(desc(messages.id))
      .limit(1);
    return row ?? null;
  }
}

function isUniqueViolation(err: unknown): boolean {
  for (let e: unknown = err; e; e = (e as { cause?: unknown }).cause) {
    if ((e as { code?: string }).code === "23505") return true;
  }
  return false;
}
