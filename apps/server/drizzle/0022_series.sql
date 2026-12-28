CREATE TABLE "series" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"deleted_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "series_id" text;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "season" integer;--> statement-breakpoint
ALTER TABLE "projects" ADD COLUMN "episode_no" integer;--> statement-breakpoint
ALTER TABLE "series" ADD CONSTRAINT "series_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "series_project" ON "series" USING btree ("project_id","created_at");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_series_id_series_id_fk" FOREIGN KEY ("series_id") REFERENCES "public"."series"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "projects_episode" ON "projects" USING btree ("series_id","season","episode_no");--> statement-breakpoint
ALTER TABLE "projects" ADD CONSTRAINT "projects_episode_whole" CHECK (num_nonnulls("projects"."series_id", "projects"."season", "projects"."episode_no") in (0, 3)
        and "projects"."season" > 0 and "projects"."episode_no" > 0);