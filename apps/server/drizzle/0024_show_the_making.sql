CREATE TABLE "scene_stills" (
	"project_id" text NOT NULL,
	"scene" text NOT NULL,
	"shot" text NOT NULL,
	"picture" text NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "scene_stills_project_id_scene_shot_pk" PRIMARY KEY("project_id","scene","shot")
);
--> statement-breakpoint
ALTER TABLE "jobs" ADD COLUMN "ready_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "scene_stills" ADD CONSTRAINT "scene_stills_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;