CREATE TABLE "generation_records" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"asset_id" text,
	"kind" text NOT NULL,
	"model" text NOT NULL,
	"prompt" text NOT NULL,
	"lyrics" text,
	"voice" text,
	"given_sha256" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"made_sha256" text,
	"request_id" text,
	"outcome" text NOT NULL,
	"reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "reports" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"asset_id" text NOT NULL,
	"share_id" text NOT NULL,
	"title" text NOT NULL,
	"reason" text NOT NULL,
	"decision" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "generation_records" ADD CONSTRAINT "generation_records_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "reports" ADD CONSTRAINT "reports_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "generation_records_owner" ON "generation_records" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX "generation_records_made" ON "generation_records" USING btree ("made_sha256");--> statement-breakpoint
CREATE INDEX "reports_asset" ON "reports" USING btree ("asset_id");