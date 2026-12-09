ALTER TABLE "item" ADD COLUMN IF NOT EXISTS "ai_summary" text;--> statement-breakpoint
ALTER TABLE "item" ADD COLUMN IF NOT EXISTS "ai_key_points" jsonb;--> statement-breakpoint
ALTER TABLE "item" ADD COLUMN IF NOT EXISTS "ai_updated_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "item" ADD COLUMN IF NOT EXISTS "share_token" varchar(48);--> statement-breakpoint
ALTER TABLE "item" ADD COLUMN IF NOT EXISTS "shared_at" timestamp with time zone;--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "item_share_token_idx" ON "item" USING btree ("share_token") WHERE "share_token" IS NOT NULL;--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "rss_feed" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "url" text NOT NULL,
  "title" varchar(200) NOT NULL,
  "site_url" text,
  "collection_id" uuid REFERENCES "collection"("id") ON DELETE SET NULL,
  "enabled" boolean DEFAULT true NOT NULL,
  "last_fetched_at" timestamp with time zone,
  "last_error" text,
  "item_count" integer DEFAULT 0 NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "rss_feed_url_idx" ON "rss_feed" USING btree ("url");
