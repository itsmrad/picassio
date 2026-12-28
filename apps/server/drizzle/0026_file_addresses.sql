CREATE TABLE "file_addresses" (
	"hash" text PRIMARY KEY NOT NULL,
	"key_id" text NOT NULL,
	"project_id" text NOT NULL,
	"takes" jsonb,
	"gives" text,
	"expires_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "file_addresses" ADD CONSTRAINT "file_addresses_key_id_api_keys_id_fk" FOREIGN KEY ("key_id") REFERENCES "public"."api_keys"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_addresses" ADD CONSTRAINT "file_addresses_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "file_addresses" ADD CONSTRAINT "file_addresses_gives_assets_id_fk" FOREIGN KEY ("gives") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;