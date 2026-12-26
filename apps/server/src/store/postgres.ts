import { and, asc, desc, eq, lt, sql } from "drizzle-orm";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import * as schema from "../db/schema.js";
import { newId } from "../ids.js";
import type { Chat, LoginCode, Message, Store, User } from "./types.js";

const { users, loginCodes, chats, chatMembers, messages } = schema;

/** Works with any Drizzle Postgres driver: node-postgres in production, PGlite locally and in tests. */
export type Database = PgDatabase<PgQueryResultHKT, typeof schema>;

export class PostgresStore implements Store {
  constructor(private db: Database) {}

  async findUserByEmail(email: string) {
    const [row] = await this.db.select().from(users).where(eq(users.email, email)).limit(1);
    return row ?? null;
  }

  async findUserById(id: string) {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  async upsertUserByEmail(email: string): Promise<User> {
    // Insert-if-missing is race safe: two requests inviting the same email get one row.
    const [created] = await this.db
      .insert(users)
      .values({ id: newId("usr"), email, displayName: email.split("@")[0] ?? email, joinedAt: null })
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
      await tx.insert(chatMembers).values(memberIds.map((userId) => ({ chatId: row.id, userId })));
      return row;
    });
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

  async addMessage(message: Message) {
    const [row] = await this.db.insert(messages).values(message).returning();
    return row!;
  }

  async listMessages(chatId: string, opts: { before?: string; limit: number }) {
    const where = opts.before
      ? and(eq(messages.chatId, chatId), lt(messages.id, opts.before))
      : eq(messages.chatId, chatId);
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
