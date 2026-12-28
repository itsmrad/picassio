ALTER TABLE "shares" ALTER COLUMN "asset_id" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "shares" ALTER COLUMN "title" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "shares" ADD COLUMN "style_id" text;--> statement-breakpoint
ALTER TABLE "shares" ADD CONSTRAINT "shares_style_id_styles_id_fk" FOREIGN KEY ("style_id") REFERENCES "public"."styles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "shares_style" ON "shares" USING btree ("style_id");--> statement-breakpoint
ALTER TABLE "shares" ADD CONSTRAINT "shares_one_thing" CHECK (num_nonnulls("shares"."asset_id", "shares"."style_id") = 1);