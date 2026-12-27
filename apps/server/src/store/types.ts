/**
 * The persistence boundary. Day 1 ships an in-memory implementation;
 * day 2 adds Postgres behind the same interface, so routes never change.
 */

export interface User {
  id: string;
  email: string;
  username: string | null;
  displayName: string;
  /** Set the first time the person verifies a sign-in code. */
  joinedAt: Date | null;
  /** When their last open connection closed (presence); null if never seen. */
  lastSeenAt: Date | null;
  emailDigest: "off" | "hourly" | "daily";
  lastDigestAt: Date | null;
  digestedUpTo: string | null;
  whoCanMessage: "everyone" | "contacts";
  createdAt: Date;
}

export interface Attachment {
  id: string;
  chatId: string;
  uploaderId: string;
  messageId: string | null;
  name: string;
  contentType: string;
  size: number;
  uploadedAt: Date | null;
  createdAt: Date;
}

export interface PushSubscription {
  endpoint: string;
  userId: string;
  p256dh: string;
  auth: string;
}

export interface Report {
  id: string;
  reporterId: string;
  reportedId: string;
  chatId: string | null;
  reason: "spam" | "harassment" | "impersonation" | "other";
  note: string | null;
  evidence: { id: string; body: string; createdAt: string }[];
  createdAt: Date;
}

export interface Chat {
  id: string;
  kind: "direct" | "group";
  name: string | null;
  createdBy: string;
  createdAt: Date;
  /** For direct chats: the two user ids sorted, so a pair has one chat. */
  directKey: string | null;
}

export interface Message {
  id: string;
  chatId: string;
  senderId: string;
  body: string;
  clientId: string | null;
  kind: "user" | "system";
  replyToId: string | null;
  editedAt: Date | null;
  deletedAt: Date | null;
  createdAt: Date;
}

export interface Reaction {
  messageId: string;
  userId: string;
  emoji: string;
}

export interface LoginCode {
  email: string;
  codeHash: string;
  expiresAt: Date;
  attempts: number;
}

export interface Session {
  id: string;
  userId: string;
  tokenHash: string;
  userAgent: string | null;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
}

export interface Receipt {
  userId: string;
  deliveredUpTo: string | null;
  readUpTo: string | null;
}

export interface Store {
  /** Throws if the database can't be reached (readiness checks). */
  ping(): Promise<void>;
  // users
  findUserByEmail(email: string): Promise<User | null>;
  findUserById(id: string): Promise<User | null>;
  /** Returns the existing user for this email, or creates an invited (not yet joined) one. */
  upsertUserByEmail(email: string): Promise<User>;
  markJoined(userId: string, at: Date): Promise<User>;
  updateDisplayName(userId: string, displayName: string): Promise<User>;
  findUserByUsername(username: string): Promise<User | null>;
  /** Claims a username; returns null if someone else already has it. */
  setUsername(userId: string, username: string): Promise<User | null>;
  setLastSeen(userId: string, at: Date): Promise<void>;
  setEmailDigest(userId: string, value: User["emailDigest"]): Promise<User>;
  setWhoCanMessage(userId: string, value: User["whoCanMessage"]): Promise<User>;
  /** Blocks (on) or unblocks (off). Repeating either is harmless. */
  setBlock(blockerId: string, blockedId: string, on: boolean): Promise<void>;
  /** People this person has blocked, most recent first. */
  listBlocked(blockerId: string): Promise<User[]>;
  /**
   * The members of a chat (for sending), plus, in a direct chat only, the
   * members who have blocked the other one. One round trip.
   */
  listMembersForSend(chatId: string): Promise<{ ids: string[]; blockers: string[] }>;
  /** Saves (or moves to this person) a browser's push subscription. */
  savePushSubscription(sub: PushSubscription): Promise<void>;
  deletePushSubscription(endpoint: string, userId?: string): Promise<void>;
  listPushSubscriptions(userIds: string[]): Promise<PushSubscription[]>;
  createAttachment(a: Attachment): Promise<void>;
  findAttachment(id: string): Promise<Attachment | null>;
  markUploaded(id: string, at: Date): Promise<void>;
  /** Ties uploaded, unsent attachments of this sender in this chat to a message; returns how many were tied. */
  attachToMessage(ids: string[], messageId: string, uploaderId: string, chatId: string): Promise<number>;
  listAttachments(messageIds: string[]): Promise<Attachment[]>;
  /** Removes a message's attachments (delete for everyone); returns them so stored files can be removed too. */
  deleteAttachmentsOf(messageId: string): Promise<Attachment[]>;
  /** File bytes for the built-in storage. */
  putBlob(attachmentId: string, data: Uint8Array): Promise<void>;
  getBlob(attachmentId: string): Promise<Uint8Array | null>;
  /** Ids of the people who have blocked this person. */
  listBlockerIds(blockedId: string): Promise<string[]>;
  /** Whether either of two people has blocked the other. */
  blocksBetween(a: string, b: string): Promise<{ aBlockedB: boolean; bBlockedA: boolean }>;
  addReport(report: Report): Promise<void>;
  listReports(limit: number): Promise<Report[]>;

  // email digests
  /** Joined users with digests on who haven't had a socket open since `awayBefore` (or ever). */
  listDigestCandidates(awayBefore: Date, limit: number): Promise<User[]>;
  /** Messages from others in the user's chats, newer than both their read marker there and `after`. Oldest first. */
  unreadForDigest(userId: string, after: string | null, limit: number): Promise<Message[]>;
  /**
   * Atomically records a digest as sent, unless one was sent after `notBefore`
   * (another server got there first). Returns whether this caller won.
   */
  claimDigest(userId: string, at: Date, notBefore: Date, upTo: string): Promise<boolean>;
  findUsersByIds(ids: string[]): Promise<User[]>;

  // sessions (one per signed-in device)
  createSession(session: Session): Promise<Session>;
  findSessionByTokenHash(tokenHash: string): Promise<Session | null>;
  /** The session and its user in one round trip (every authenticated request needs both). */
  findSessionWithUser(tokenHash: string): Promise<{ session: Session; user: User } | null>;
  touchSession(id: string, at: Date): Promise<void>;
  deleteSession(id: string): Promise<void>;
  /** Returns the ids of the deleted sessions. */
  deleteSessionsForUser(userId: string): Promise<string[]>;
  listSessionsForUser(userId: string): Promise<Session[]>;
  /** Ids of everyone who shares at least one chat with this user (including the user). */
  listContactIds(userId: string): Promise<string[]>;

  // sign-in codes (one active code per email)
  saveLoginCode(code: LoginCode): Promise<void>;
  getLoginCode(email: string): Promise<LoginCode | null>;
  bumpLoginCodeAttempts(email: string): Promise<void>;
  deleteLoginCode(email: string): Promise<void>;

  // chats
  /** Creates a chat; its creator is its first admin. */
  createChat(chat: Chat, memberIds: string[]): Promise<Chat>;
  findDirectChat(directKey: string): Promise<Chat | null>;
  findChatById(id: string): Promise<Chat | null>;
  listChatsForUser(userId: string): Promise<Chat[]>;
  listMemberIds(chatId: string): Promise<string[]>;
  /** Members with their roles, in the order they joined. */
  listMembers(chatId: string): Promise<Array<{ userId: string; role: "admin" | "member" }>>;
  /** Adds people (already-members are skipped). Returns the ids actually added. */
  addMembers(chatId: string, userIds: string[]): Promise<string[]>;
  removeMember(chatId: string, userId: string): Promise<void>;
  setRole(chatId: string, userId: string, role: "admin" | "member"): Promise<void>;
  renameChat(chatId: string, name: string): Promise<Chat>;
  isMember(chatId: string, userId: string): Promise<boolean>;

  // receipts
  listReceipts(chatId: string): Promise<Receipt[]>;
  /**
   * Moves a member's cursors forward (never back; read also moves delivered).
   * Returns the cursors after the update.
   */
  advanceReceipt(chatId: string, userId: string, upTo: { delivered?: string; read?: string }): Promise<Receipt>;
  findMessage(chatId: string, messageId: string): Promise<Message | null>;
  /** Messages by id within one chat (ids from elsewhere are ignored). */
  findMessagesByIds(chatId: string, ids: string[]): Promise<Message[]>;
  /**
   * Newest first: user messages in the person's chats whose words start with
   * every one of `terms` (lower case letters and digits only). Deleted messages never match.
   */
  searchMessages(userId: string, terms: string[], opts: { chatId?: string; before?: string; limit: number }): Promise<Message[]>;
  /** Edits a message's body, or deletes it for everyone (erasing the body and its reactions). */
  updateMessage(chatId: string, messageId: string, change: { body: string; editedAt: Date } | { deletedAt: Date }): Promise<Message | null>;
  /** Sets or (with null) removes a person's reaction on a message. */
  setReaction(messageId: string, userId: string, emoji: string | null): Promise<void>;
  listReactions(messageIds: string[]): Promise<Reaction[]>;
  /** Messages from others in the chat with id > readUpTo. */
  countUnread(chatId: string, userId: string, readUpTo: string | null): Promise<number>;
  /** Messages in any of the user's chats with id > since, oldest first. */
  listMessagesSince(userId: string, since: string | undefined, limit: number): Promise<Message[]>;

  // messages
  /**
   * Saves a message. If the sender already sent one with the same clientId,
   * nothing is written and the original comes back with created: false.
   */
  addMessage(message: Message): Promise<{ message: Message; created: boolean }>;
  /** Newest first is NOT returned: result is oldest to newest, at most `limit`. */
  listMessages(chatId: string, opts: { before?: string; after?: string; limit: number }): Promise<Message[]>;
  lastMessage(chatId: string): Promise<Message | null>;
}
