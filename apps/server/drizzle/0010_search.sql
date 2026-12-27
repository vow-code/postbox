-- Full text search over message bodies. The "simple" configuration lower-cases
-- and splits words without stemming or stop words, so it works the same for
-- every language and prefix queries ("din:*") match as you type.
-- A generated column (not in the Drizzle schema, so reads never fetch it).
ALTER TABLE "messages" ADD COLUMN "search" tsvector GENERATED ALWAYS AS (to_tsvector('simple', "body")) STORED;--> statement-breakpoint
CREATE INDEX "messages_search_idx" ON "messages" USING gin ("search");
