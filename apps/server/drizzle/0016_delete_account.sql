ALTER TABLE "usage" DROP CONSTRAINT "usage_owner_id_user_id_fk";
--> statement-breakpoint
ALTER TABLE "usage" ALTER COLUMN "owner_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "user" ADD COLUMN "deleted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "usage" ADD CONSTRAINT "usage_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chats_owner" ON "chats" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "events_project" ON "events" USING btree ("project_id","id");--> statement-breakpoint
CREATE INDEX "style_uses_owner" ON "style_uses" USING btree ("owner_id");--> statement-breakpoint
CREATE INDEX "usage_project" ON "usage" USING btree ("project_id") WHERE "usage"."project_id" is not null;