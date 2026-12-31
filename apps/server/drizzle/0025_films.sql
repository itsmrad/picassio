CREATE TABLE "film_takes" (
	"id" text PRIMARY KEY NOT NULL,
	"film_id" text NOT NULL,
	"shot_id" text NOT NULL,
	"asset_id" text NOT NULL,
	"hash" text NOT NULL,
	"made" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "films" (
	"id" text PRIMARY KEY NOT NULL,
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"shape" text NOT NULL,
	"shared" text DEFAULT '' NOT NULL,
	"shots" jsonb NOT NULL,
	"moved" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "asked_here" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "film_takes" ADD CONSTRAINT "film_takes_film_id_films_id_fk" FOREIGN KEY ("film_id") REFERENCES "public"."films"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "film_takes" ADD CONSTRAINT "film_takes_asset_id_assets_id_fk" FOREIGN KEY ("asset_id") REFERENCES "public"."assets"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "films" ADD CONSTRAINT "films_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "film_takes_film" ON "film_takes" USING btree ("film_id","created_at");--> statement-breakpoint
CREATE INDEX "film_takes_asset" ON "film_takes" USING btree ("asset_id");--> statement-breakpoint
CREATE UNIQUE INDEX "films_name" ON "films" USING btree ("project_id","name");