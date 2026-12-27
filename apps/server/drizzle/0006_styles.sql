CREATE TABLE "style_examples" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"style_id" text NOT NULL,
	"name" text NOT NULL,
	"source_url" text,
	"asset_id" text,
	"keep" boolean NOT NULL,
	"status" text NOT NULL,
	"error" text,
	"job_id" text,
	"file_hash" text,
	"analysis" jsonb,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "styles" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"name" text NOT NULL,
	"measured" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"chosen" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "style_examples" ADD CONSTRAINT "style_examples_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "style_examples" ADD CONSTRAINT "style_examples_style_id_styles_id_fk" FOREIGN KEY ("style_id") REFERENCES "public"."styles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "style_examples" ADD CONSTRAINT "style_examples_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "styles" ADD CONSTRAINT "styles_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "style_examples_style" ON "style_examples" USING btree ("style_id","created_at");--> statement-breakpoint
CREATE INDEX "style_examples_file" ON "style_examples" USING btree ("owner_id","file_hash");--> statement-breakpoint
CREATE INDEX "style_examples_asset" ON "style_examples" USING btree ("asset_id");--> statement-breakpoint
CREATE INDEX "styles_owner" ON "styles" USING btree ("owner_id","updated_at");