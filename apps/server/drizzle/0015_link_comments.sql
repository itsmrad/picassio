ALTER TABLE "comments" ADD COLUMN "share_id" text;--> statement-breakpoint
ALTER TABLE "comments" ADD COLUMN "name" text;--> statement-breakpoint
ALTER TABLE "shares" ADD COLUMN "comments" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "comments" ADD CONSTRAINT "comments_share_id_shares_id_fk" FOREIGN KEY ("share_id") REFERENCES "public"."shares"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "comments_share" ON "comments" USING btree ("share_id");