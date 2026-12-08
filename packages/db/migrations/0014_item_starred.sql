ALTER TABLE "item" ADD COLUMN IF NOT EXISTS "starred" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "item_starred_idx" ON "item" USING btree ("starred","saved_at");
