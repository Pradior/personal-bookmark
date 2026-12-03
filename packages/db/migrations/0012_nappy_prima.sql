CREATE TYPE "public"."canvas_kind" AS ENUM('whiteboard', 'flow', 'arch', 'chart', 'poster');--> statement-breakpoint
CREATE TABLE "canvas" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"name" varchar(120) NOT NULL,
	"kind" "canvas_kind" DEFAULT 'whiteboard' NOT NULL,
	"data" jsonb DEFAULT '{"elements":[],"appState":{}}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "canvas_updated_idx" ON "canvas" USING btree ("updated_at");