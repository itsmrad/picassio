ALTER TABLE "revisions" ADD COLUMN "commit_id" text;--> statement-breakpoint
CREATE UNIQUE INDEX "revisions_commit" ON "revisions" USING btree ("project_id","commit_id");