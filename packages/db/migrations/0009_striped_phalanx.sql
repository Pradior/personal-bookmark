ALTER TYPE "public"."asset_kind" ADD VALUE 'file';--> statement-breakpoint
ALTER TABLE "asset" ADD COLUMN "note_id" uuid;--> statement-breakpoint
ALTER TABLE "asset" ADD COLUMN "file_name" varchar(200);--> statement-breakpoint
ALTER TABLE "asset" ADD CONSTRAINT "asset_note_id_note_id_fk" FOREIGN KEY ("note_id") REFERENCES "public"."note"("id") ON DELETE cascade ON UPDATE no action;