ALTER TABLE "users" ADD COLUMN "email_digest" text DEFAULT 'hourly' NOT NULL;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "last_digest_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "digested_up_to" text;