import { customType, index, integer, jsonb, pgTable, primaryKey, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";

/**
 * Postgres schema. Ids are the app's own time-sortable strings (see ids.ts),
 * so ordering by id is ordering by creation time.
 */

export const users = pgTable("users", {
  id: text("id").primaryKey(),
  /** Always stored lower-cased and trimmed; it's the person's identity. */
  email: text("email").notNull().unique(),
  /** Public handle, lower case; null until the person picks one. */
  username: text("username").unique(),
  displayName: text("display_name").notNull(),
  joinedAt: timestamp("joined_at", { withTimezone: true }),
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }),
  /** "off", "hourly" or "daily": email about unread messages while away. */
  emailDigest: text("email_digest", { enum: ["off", "hourly", "daily"] }).notNull().default("hourly"),
  lastDigestAt: timestamp("last_digest_at", { withTimezone: true }),
  /** Newest message already included in a digest, so nothing is emailed twice. */
  digestedUpTo: text("digested_up_to"),
  /** "everyone" or "contacts": who can start a chat with this person or add them to a group. */
  whoCanMessage: text("who_can_message", { enum: ["everyone", "contacts"] }).notNull().default("everyone"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});

/** One live sign-in code per email; the code itself is only stored hashed. */
export const loginCodes = pgTable("login_codes", {
  email: text("email").primaryKey(),
  codeHash: text("code_hash").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  attempts: integer("attempts").notNull().default(0),
});

export const chats = pgTable(
  "chats",
  {
    id: text("id").primaryKey(),
    kind: text("kind", { enum: ["direct", "group"] }).notNull(),
    name: text("name"),
    createdBy: text("created_by")
      .notNull()
      .references(() => users.id),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    /** Sorted member ids for direct chats, so each pair has exactly one chat. */
    directKey: text("direct_key"),
  },
  (t) => [uniqueIndex("chats_direct_key_unique").on(t.directKey)],
);

export const chatMembers = pgTable(
  "chat_members",
  {
    chatId: text("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    joinedAt: timestamp("joined_at", { withTimezone: true }).notNull().defaultNow(),
    /**
     * Receipts as two cursors per member instead of a row per message per reader:
     * a message is delivered/read for this member if its id <= the cursor.
     * O(members) storage, and one UPDATE marks a whole backlog as read.
     */
    deliveredUpTo: text("delivered_up_to"),
    readUpTo: text("read_up_to"),
    /** Group admins can add and remove people, rename the group and make others admins. */
    role: text("role", { enum: ["admin", "member"] }).notNull().default("member"),
  },
  (t) => [primaryKey({ columns: [t.chatId, t.userId] }), index("chat_members_user_idx").on(t.userId)],
);

export const messages = pgTable(
  "messages",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    senderId: text("sender_id")
      .notNull()
      .references(() => users.id),
    body: text("body").notNull(),
    /** Client-made id that makes sends idempotent: one message per sender and clientId. */
    clientId: text("client_id"),
    /** "system" rows record group events; the sender is whoever caused it. */
    kind: text("kind", { enum: ["user", "system"] }).notNull().default("user"),
    /** The message this one quotes. Plain text, not a foreign key: a quoted message can be deleted. */
    replyToId: text("reply_to_id"),
    editedAt: timestamp("edited_at", { withTimezone: true }),
    /** Deleted for everyone: the body is erased, the row stays so replies and receipts still line up. */
    deletedAt: timestamp("deleted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Serves "latest messages in a chat" and "messages before X" without a sort.
    index("messages_chat_id_id_idx").on(t.chatId, t.id),
    uniqueIndex("messages_sender_client_id_unique").on(t.senderId, t.clientId),
  ],
);

/**
 * Sign-in sessions, one per device. The browser holds a random token in an
 * httpOnly cookie; only an HMAC of it is stored, so a database leak can't be
 * turned into working cookies. Deleting rows signs devices out.
 */
export const sessions = pgTable(
  "sessions",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull().unique(),
    userAgent: text("user_agent"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  },
  (t) => [index("sessions_user_idx").on(t.userId)],
);

/** One reaction per person per message; changing it replaces the emoji. */
export const messageReactions = pgTable(
  "message_reactions",
  {
    messageId: text("message_id")
      .notNull()
      .references(() => messages.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    emoji: text("emoji").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.messageId, t.userId] })],
);

/** A person (blocker) who doesn't want to hear from another (blocked). */
export const blocks = pgTable(
  "blocks",
  {
    blockerId: text("blocker_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    blockedId: text("blocked_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.blockerId, t.blockedId] }), index("blocks_blocked_idx").on(t.blockedId)],
);

/** Reports for whoever runs the server to review, with copies of the reported person's recent messages. */
export const reports = pgTable(
  "reports",
  {
    id: text("id").primaryKey(),
    reporterId: text("reporter_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    reportedId: text("reported_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    chatId: text("chat_id"),
    reason: text("reason", { enum: ["spam", "harassment", "impersonation", "other"] }).notNull(),
    note: text("note"),
    /** Up to 10 of the reported person's latest messages in that chat, copied when the report was made. */
    evidence: jsonb("evidence").$type<{ id: string; body: string; createdAt: string }[]>().notNull().default([]),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("reports_reported_idx").on(t.reportedId)],
);

/** Raw bytes, so bytea columns read and write Uint8Array. */
const bytea = customType<{ data: Uint8Array; driverData: Uint8Array }>({ dataType: () => "bytea" });

/** A photo or file: created when the upload starts, confirmed when it lands, tied to a message when sent. */
export const attachments = pgTable(
  "attachments",
  {
    id: text("id").primaryKey(),
    chatId: text("chat_id")
      .notNull()
      .references(() => chats.id, { onDelete: "cascade" }),
    uploaderId: text("uploader_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    messageId: text("message_id").references(() => messages.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    contentType: text("content_type").notNull(),
    size: integer("size").notNull(),
    uploadedAt: timestamp("uploaded_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("attachments_message_idx").on(t.messageId)],
);

/** File bytes when no object storage (S3/R2) is set up. Fine for a demo; use S3 for real traffic. */
export const attachmentBlobs = pgTable("attachment_blobs", {
  attachmentId: text("attachment_id")
    .primaryKey()
    .references(() => attachments.id, { onDelete: "cascade" }),
  data: bytea("data").notNull(),
});

/** A browser that asked for notifications (Web Push). The endpoint is unique per browser. */
export const pushSubscriptions = pgTable(
  "push_subscriptions",
  {
    endpoint: text("endpoint").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    p256dh: text("p256dh").notNull(),
    auth: text("auth").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("push_subscriptions_user_idx").on(t.userId)],
);
