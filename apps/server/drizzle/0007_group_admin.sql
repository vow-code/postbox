ALTER TABLE "chat_members" ADD COLUMN "role" text DEFAULT 'member' NOT NULL;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "kind" text DEFAULT 'user' NOT NULL;--> statement-breakpoint
-- Existing groups: whoever created a chat is its first admin.
UPDATE "chat_members" SET "role" = 'admin' FROM "chats" WHERE "chats"."id" = "chat_members"."chat_id" AND "chats"."created_by" = "chat_members"."user_id";
