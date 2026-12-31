ALTER TABLE "jobs" ADD COLUMN "asked_here" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "runs" ADD COLUMN "asked_here" boolean DEFAULT false NOT NULL;