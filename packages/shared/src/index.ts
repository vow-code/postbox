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

export const CreateChatBody = z.object({
  /** Everyone else in the chat. One email makes a direct chat, more makes a group. */
  emails: z.array(Email).min(1, "Add at least one email").max(256),
  /** Required for groups, ignored for direct chats. */
  name: z.string().trim().min(1).max(80).optional(),
});
export type CreateChatBody = z.infer<typeof CreateChatBody>;

export const SendMessageBody = z.object({
  body: z.string().trim().min(1, "Message is empty").max(4000),
});
export type SendMessageBody = z.infer<typeof SendMessageBody>;

export const ListMessagesQuery = z.object({
  /** Return messages created before this message id (for scrolling back). */
  before: z.string().optional(),
  limit: z.coerce.number().int().min(1).max(100).default(50),
});
export type ListMessagesQuery = z.infer<typeof ListMessagesQuery>;

// ---------- Resources returned by the API ----------

export interface UserDto {
  id: string;
  email: string;
  displayName: string;
  /** False until the person signs in for the first time (they were only invited). */
  joined: boolean;
}

export interface MessageDto {
  id: string;
  chatId: string;
  senderId: string;
  body: string;
  createdAt: string;
}

export interface ChatDto {
  id: string;
  kind: "direct" | "group";
  /** Group name, or the other person's name for a direct chat. */
  title: string;
  members: UserDto[];
  lastMessage: MessageDto | null;
  createdAt: string;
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
  /** Someone you share a chat with changed their profile (or you did, on another device). */
  | { type: "user.updated"; user: UserDto };

/** Dev-only: emails the console mailer "sent", so a demo needs no inbox. */
export interface OutboxEntry {
  to: string;
  subject: string;
  text: string;
  sentAt: string;
}
