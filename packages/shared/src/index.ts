import { z } from "zod";

/**
 * Contracts shared by the server and the web client.
 * Every request body is validated on the server with these schemas,
 * and the client uses the inferred types, so the two can't drift apart.
 */

export const Email = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email({ message: "Enter a valid email address" }));

/** Public handle people use to find each other: stored lower case, shown as @name. */
export const Username = z
  .string()
  .trim()
  .transform((s) => s.replace(/^@/, "").toLowerCase())
  .pipe(
    z
      .string()
      .regex(/^[a-z0-9_]{3,20}$/, "Use 3 to 20 letters, numbers or underscores")
      .refine((u) => !RESERVED_USERNAMES.has(u), "That username is reserved"),
  );

export const RESERVED_USERNAMES = new Set(["admin", "administrator", "api", "me", "postbox", "root", "support", "system", "help"]);

/**
 * One entry in "who to chat with": an @username, or an email to invite someone
 * who isn't on Postbox yet. A bare word counts as a username.
 */
export function parseRecipient(raw: string): { username: string } | { email: string } | { error: string } {
  const value = raw.trim();
  if (/^[^@\s]+@[^@\s]+$/.test(value)) {
    const email = Email.safeParse(value);
    return email.success ? { email: email.data } : { error: `"${value}" isn't a valid email` };
  }
  const username = Username.safeParse(value);
  return username.success ? { username: username.data } : { error: `"${value}": ${username.error.issues[0]?.message}` };
}

export const SetUsernameBody = z.object({ username: Username });
export type SetUsernameBody = z.infer<typeof SetUsernameBody>;

export const RequestCodeBody = z.object({ email: Email });
export type RequestCodeBody = z.infer<typeof RequestCodeBody>;

export const VerifyCodeBody = z.object({
  email: Email,
  code: z.string().trim().regex(/^\d{6}$/, "The code is 6 digits"),
});
export type VerifyCodeBody = z.infer<typeof VerifyCodeBody>;

export const UpdateMeBody = z.object({
  displayName: z.string().trim().min(1, "Name can't be empty").max(40, "Keep it under 40 characters"),
});
export type UpdateMeBody = z.infer<typeof UpdateMeBody>;

/** How often to email you about unread messages while you're away. */
export const EmailDigest = z.enum(["off", "hourly", "daily"]);
export type EmailDigest = z.infer<typeof EmailDigest>;
export const NotificationSettingsBody = z.object({ emailDigest: EmailDigest });

/** Who can start a new chat with you, or add you to a group: anyone, or only people you already share a chat with. */
export const WhoCanMessage = z.enum(["everyone", "contacts"]);
export type WhoCanMessage = z.infer<typeof WhoCanMessage>;
export const PrivacySettingsBody = z.object({ whoCanMessage: WhoCanMessage });

/** A browser's Web Push subscription (what PushManager.subscribe returns, as JSON). */
export const PushSubscriptionBody = z.object({
  endpoint: z.url({ protocol: /^https$/ }).max(1000),
  keys: z.object({ p256dh: z.string().min(40).max(200), auth: z.string().min(16).max(100) }),
});

export const ReportReason = z.enum(["spam", "harassment", "impersonation", "other"]);
export type ReportReason = z.infer<typeof ReportReason>;
/** Report a person, optionally pointing at the chat it happened in. */
export const ReportBody = z.object({
  userId: z.string().min(1),
  chatId: z.string().optional(),
  reason: ReportReason,
  note: z.string().trim().max(1000).optional(),
  /** Also block them (the app's default). */
  block: z.boolean().default(true),
});
export type ReportBody = z.infer<typeof ReportBody>;
export type NotificationSettingsBody = z.infer<typeof NotificationSettingsBody>;

export const CreateChatBody = z
  .object({
    /** Everyone else in the chat, as @usernames or emails. One person makes a direct chat, more makes a group. */
    to: z.array(z.string().trim().min(1)).max(256).optional(),
    /** Older clients send emails only; still accepted. */
    emails: z.array(Email).max(256).optional(),
    /** Required for groups, ignored for direct chats. */
    name: z.string().trim().min(1).max(80).optional(),
  })
  .refine((b) => (b.to?.length ?? 0) + (b.emails?.length ?? 0) > 0, "Add at least one @username or email");
export type CreateChatBody = z.infer<typeof CreateChatBody>;

export const SendMessageBody = z
  .object({
  body: z.string().trim().max(4000).default(""),
  /**
   * A random id the client makes for each message before sending. Sending the
   * same clientId again (a retry after a timeout) returns the original message
   * instead of creating a duplicate.
   */
  clientId: z.string().uuid().optional(),
  /** Reply to (quote) another message in the same chat. */
  replyToId: z.string().min(1).max(64).optional(),
  /** Files uploaded with POST /api/chats/:id/attachments, sent with this message. */
  attachmentIds: z.array(z.string().min(1).max(64)).max(10).optional(),
})
  .refine((m) => m.body.length > 0 || (m.attachmentIds?.length ?? 0) > 0, { message: "Message is empty", path: ["body"] });
export type SendMessageBody = z.infer<typeof SendMessageBody>;

/**
 * Moves your delivery and read markers forward in a chat. Each marker is a
 * message id: everything up to and including it counts as delivered or read.
 * Markers never move backwards, and reading implies delivery.
 */
export const ReceiptBody = z
  .object({
    deliveredUpTo: z.string().min(1).max(64).optional(),
    readUpTo: z.string().min(1).max(64).optional(),
  })
  .refine((b) => b.deliveredUpTo || b.readUpTo, "Send deliveredUpTo or readUpTo");
export type ReceiptBody = z.infer<typeof ReceiptBody>;

export const SyncQuery = z.object({
  /** Newest message id the client already has; omit to get the most recent messages. */
  since: z.string().max(64).optional(),
  limit: z.coerce.number().int().min(1).max(500).default(200),
});
export type SyncQuery = z.infer<typeof SyncQuery>;

/** One emoji, as a reaction. */
export const ReactionBody = z.object({
  emoji: z
    .string()
    .min(1)
    .max(16)
    .regex(/^\p{Extended_Pictographic}[\p{Extended_Pictographic}\p{Emoji_Modifier}\u200d\ufe0f]*$/u, "React with one emoji")
    // One visible emoji (👍🏽 and 👨‍👩‍👧 count as one), not several in a row.
    .refine((s) => [...new Intl.Segmenter(undefined, { granularity: "grapheme" }).segment(s)].length === 1, "React with one emoji"),
});
export type ReactionBody = z.infer<typeof ReactionBody>;

export const AddMembersBody = z.object({ to: z.array(z.string().trim().min(1)).min(1).max(256) });
export type AddMembersBody = z.infer<typeof AddMembersBody>;
export const RenameChatBody = z.object({ name: z.string().trim().min(1, "Give the group a name").max(60) });
export type RenameChatBody = z.infer<typeof RenameChatBody>;
export const SetRoleBody = z.object({ role: z.enum(["admin", "member"]) });
export type SetRoleBody = z.infer<typeof SetRoleBody>;

/** Ask for a summary of a chat since a message (usually your read marker when you opened it). */
export const CatchUpBody = z.object({
  since: z.string().min(1).max(64).optional(),
});
export type CatchUpBody = z.infer<typeof CatchUpBody>;

/**
 * What a browser may send over the websocket. Messages still go over HTTP
 * (they need a response); the socket only carries short-lived signals.
 */
export const ClientEvent = z.discriminatedUnion("type", [
  z.object({ type: z.literal("typing"), chatId: z.string().min(1).max(64) }),
]);
export type ClientEvent = z.infer<typeof ClientEvent>;

/** Everything that happened in your chats after `since`, oldest first. */
export interface SyncResponse {
  messages: MessageDto[];
  /** More messages are waiting: call again with since = the last id here. */
  hasMore: boolean;
}

export const ListMessagesQuery = z.object({
  /** Return messages created before this message id (for scrolling back). */
  before: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListMessagesQuery = z.infer<typeof ListMessagesQuery>;

/** Search your messages; `chatId` limits it to one chat, `before` pages back. */
export const SearchQuery = z.object({
  q: z.string().trim().min(2, "Type at least 2 characters").max(100),
  chatId: z.string().optional(),
  before: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(50).default(20),
});
export type SearchQuery = z.infer<typeof SearchQuery>;

// ---------- Resources returned by the API ----------

export interface UserDto {
  id: string;
  displayName: string;
  /** Public handle without the @, or null until they pick one. */
  username: string | null;
  /** Only present on your own profile: other people never see your email. */
  email?: string;
  /** For someone without a username yet (e.g. invited by email): a masked email like "ra•••@gmail.com". */
  emailHint?: string;
  /** False until the person signs in for the first time (they were only invited). */
  joined: boolean;
  /** Your own email digest setting; only present on yourself. */
  emailDigest?: EmailDigest;
  /** Your own privacy setting; only present on yourself. */
  whoCanMessage?: WhoCanMessage;
}

export interface MessageDto {
  id: string;
  chatId: string;
  senderId: string;
  body: string;
  createdAt: string;
  /** The sender's own id for this message, used to match a pending message with the saved one. */
  clientId: string | null;
  /** "system" for group events (added, removed, left, renamed); the body is then a description. */
  kind: "user" | "system";
  /** The message this one replies to, with enough to show a quote. */
  replyTo: { id: string; senderId: string; body: string; deleted: boolean } | null;
  /** Emoji reactions, one per person. */
  reactions: ReactionDto[];
  /** When the sender last edited it, if they did. */
  editedAt: string | null;
  /** Deleted for everyone: the body is then empty. */
  deleted: boolean;
  /** Photos and files sent with the message. */
  attachments: AttachmentDto[];
}

/** File types people can share. Only these images are ever shown inline; everything else downloads. */
export const INLINE_IMAGE_TYPES = ["image/jpeg", "image/png", "image/gif", "image/webp"] as const;
export const ATTACHMENT_TYPES = [
  ...INLINE_IMAGE_TYPES,
  "application/pdf",
  "text/plain",
  "text/csv",
  "application/zip",
  "audio/mpeg",
  "video/mp4",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
] as const;

/** Ask to upload one file: the server answers with where to PUT it. */
export const CreateUploadBody = z.object({
  name: z.string().trim().min(1).max(200),
  contentType: z.enum(ATTACHMENT_TYPES, { message: "That kind of file can't be shared yet." }),
  size: z.number().int().min(1),
});
export type CreateUploadBody = z.infer<typeof CreateUploadBody>;

export interface UploadTicketDto {
  attachmentId: string;
  /** PUT the file's bytes here with exactly these headers. */
  uploadUrl: string;
  headers: Record<string, string>;
  /** Largest file the server takes, in bytes. */
  maxBytes: number;
}

export interface AttachmentDto {
  id: string;
  name: string;
  contentType: string;
  size: number;
  /** Same-origin URL that checks you're in the chat, then serves (or redirects to) the file. */
  url: string;
}

/** How long after sending a message its sender can still edit it, or delete it for everyone. */
export const EDIT_WINDOW_MS = 15 * 60_000;
export const DELETE_WINDOW_MS = 60 * 60_000;

export const EditMessageBody = z.object({
  body: z.string().trim().min(1, "Message is empty").max(4000),
});
export type EditMessageBody = z.infer<typeof EditMessageBody>;

/** One search hit: the message, where it is, and a snippet with the matching words marked. */
export interface SearchResultDto {
  message: MessageDto;
  chatTitle: string;
  snippet: { text: string; match: boolean }[];
}

export interface SearchResponse {
  results: SearchResultDto[];
  /** Pass the last result's message id as `before` to get older hits. */
  hasMore: boolean;
}

export interface ReactionDto {
  emoji: string;
  userIds: string[];
}

/** How far one member has received and read a chat (message ids; ids sort by time). */
export interface ReceiptDto {
  userId: string;
  deliveredUpTo: string | null;
  readUpTo: string | null;
}

export interface CatchUpResponse {
  /** A few short lines, "- " bullets, written for you. */
  summary: string;
  /** How many messages it covers. 0 means there was nothing to summarise. */
  messageCount: number;
  /** Newest message the summary covers. */
  upTo: string | null;
  /** "claude" or "fake" (the offline stand-in), so the UI can say which. */
  provider: string;
}

/** Drafts the reader can tap to put in the composer. Nothing is ever sent for them. */
export interface SuggestRepliesResponse {
  suggestions: string[];
  provider: string;
}

/** Which optional features this server has switched on. */
export interface FeaturesDto {
  /** Provider name for "Catch me up", or null when it's off. */
  catchUp: string | null;
}

/** Whether someone you share a chat with has Postbox open, and when they last did. */
export interface PresenceDto {
  userId: string;
  online: boolean;
  /** When their last open tab closed; null if never seen, or while online. */
  lastSeenAt: string | null;
}

export interface ChatDto {
  id: string;
  kind: "direct" | "group";
  /** Group name, or the other person's name for a direct chat. */
  title: string;
  members: UserDto[];
  lastMessage: MessageDto | null;
  createdAt: string;
  /** One entry per member, used to show ✓✓ and read ticks. */
  receipts: ReceiptDto[];
  /** Messages from others after your read marker. */
  unreadCount: number;
  /** Group admins' ids. Admins can add and remove people, rename, and make others admins. */
  admins: string[];
  /** Direct chats: you blocked the other person. */
  blockedByYou: boolean;
  /** False in a direct chat where either person has blocked the other. */
  canSend: boolean;
}

/** Signing in sets an httpOnly session cookie; the body only carries the user. */
export interface AuthResponse {
  user: UserDto;
}

/** One signed-in device. */
export interface SessionDto {
  id: string;
  device: string;
  createdAt: string;
  lastSeenAt: string;
  current: boolean;
}

export interface ApiError {
  error: string;
  details?: unknown;
}

// ---------- Realtime events pushed over the websocket ----------

export type ServerEvent =
  | { type: "hello"; userId: string }
  | { type: "chat.created"; chat: ChatDto }
  | { type: "message.created"; message: MessageDto }
  /** A member's delivery or read marker moved forward. */
  | { type: "receipt.updated"; chatId: string; receipt: ReceiptDto }
  /** Someone you share a chat with changed their profile (or you did, on another device). */
  | { type: "user.updated"; user: UserDto }
  /** A contact came online or went offline. */
  | { type: "presence.updated"; presence: PresenceDto }
  /** A chat changed (members, name, admins); replaces the client's copy. */
  | { type: "chat.updated"; chat: ChatDto }
  /** You were removed from a chat, or left it on another device. */
  | { type: "chat.removed"; chatId: string }
  /** A message was edited or deleted for everyone. */
  | { type: "message.updated"; message: MessageDto }
  /** A message's reactions changed. */
  | { type: "reactions.updated"; chatId: string; messageId: string; reactions: ReactionDto[] }
  /** Someone is typing in a chat. Not stored; it expires on the client after a few seconds. */
  | { type: "typing"; chatId: string; userId: string };

/** Dev-only: emails the console mailer "sent", so a demo needs no inbox. */
export interface OutboxEntry {
  to: string;
  subject: string;
  text: string;
  sentAt: string;
}
