CREATE TABLE "web_films" (
	"project_id" text NOT NULL,
	"name" text NOT NULL,
	"shape" text NOT NULL,
	"shots" jsonb NOT NULL,
	"seen" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"filmed" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"placed" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "web_films_project_id_name_pk" PRIMARY KEY("project_id","name")
);
--> statement-breakpoint
ALTER TABLE "chat_messages" ADD COLUMN "waits_for" jsonb;--> statement-breakpoint
ALTER TABLE "web_films" ADD CONSTRAINT "web_films_project_id_projects_id_fk" FOREIGN KEY ("project_id") REFERENCES "public"."projects"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "chat_messages_waiting" ON "chat_messages" USING btree ("chat_id") WHERE "chat_messages"."waits_for" is not null;