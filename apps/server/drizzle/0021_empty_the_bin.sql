DROP INDEX "usage_run";--> statement-breakpoint
DROP INDEX "usage_platform";--> statement-breakpoint
CREATE INDEX "assets_unfinished" ON "assets" USING btree ("created_at") WHERE "assets"."status" = 'uploading';--> statement-breakpoint
CREATE INDEX "events_created" ON "events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "jobs_sent" ON "jobs" USING btree ("finished_at") WHERE "jobs"."type" = 'webhook.send';--> statement-breakpoint
CREATE INDEX "jobs_snapshots" ON "jobs" USING btree ("finished_at") WHERE "jobs"."type" = 'export' and jsonb_exists("jobs"."payload", 'snapshot');--> statement-breakpoint
CREATE INDEX "projects_removed" ON "projects" USING btree ("deleted_at") WHERE "projects"."deleted_at" is not null;--> statement-breakpoint
CREATE INDEX "usage_run" ON "usage" USING btree ("run_id","cost_usd");--> statement-breakpoint
CREATE INDEX "usage_platform" ON "usage" USING btree ("provider","cost_usd") WHERE "usage"."paid_by" = 'platform';