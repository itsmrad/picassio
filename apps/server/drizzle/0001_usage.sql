CREATE TABLE "usage" (
	"id" text PRIMARY KEY NOT NULL,
	"owner_id" text NOT NULL,
	"project_id" text,
	"run_id" text,
	"provider" text NOT NULL,
	"model" text NOT NULL,
	"purpose" text NOT NULL,
	"paid_by" text NOT NULL,
	"status" text NOT NULL,
	"cost_usd" numeric(14, 8) NOT NULL,
	"units" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"duration_ms" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "usage" ADD CONSTRAINT "usage_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage" ADD CONSTRAINT "usage_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "usage_owner" ON "usage" USING btree ("owner_id","created_at");--> statement-breakpoint
CREATE INDEX "usage_run" ON "usage" USING btree ("run_id");--> statement-breakpoint
CREATE INDEX "usage_platform" ON "usage" USING btree ("provider") WHERE "usage"."paid_by" = 'platform';