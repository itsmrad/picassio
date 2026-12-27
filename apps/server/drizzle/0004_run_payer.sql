ALTER TABLE "runs" ADD COLUMN "key_id" text;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "review_steps" jsonb DEFAULT '[]'::jsonb NOT NULL;