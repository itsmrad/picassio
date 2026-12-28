CREATE TABLE "style_uses" (
	"project_id" text NOT NULL,
	"style_id" text NOT NULL,
	"owner_id" text NOT NULL,
	"values" jsonb NOT NULL,
	"looks" jsonb NOT NULL,
	"made" jsonb NOT NULL,
	"job_id" text NOT NULL,
	"report" jsonb NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "style_uses_project_id_style_id_pk" PRIMARY KEY("project_id","style_id")
);
--> statement-breakpoint
ALTER TABLE "styles" ADD COLUMN "preset" text;--> statement-breakpoint
ALTER TABLE "style_uses" ADD CONSTRAINT "style_uses_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "style_uses" ADD CONSTRAINT "style_uses_style_id_styles_id_fk" FOREIGN KEY ("style_id") REFERENCES "public"."styles"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "style_uses" ADD CONSTRAINT "style_uses_owner_id_user_id_fk" FOREIGN KEY ("owner_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "style_uses_style" ON "style_uses" USING btree ("style_id");