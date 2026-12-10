ALTER TABLE "browser_sessions" ADD COLUMN "workspace_integration_id" uuid;--> statement-breakpoint
ALTER TABLE "browser_sessions" ADD COLUMN "persistence_scope" text;--> statement-breakpoint
ALTER TABLE "browser_sessions" ADD COLUMN "persistence_key" text;--> statement-breakpoint
ALTER TABLE "browser_sessions" ADD CONSTRAINT "browser_sessions_workspace_integration_id_workspace_integrations_id_fk" FOREIGN KEY ("workspace_integration_id") REFERENCES "public"."workspace_integrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "browser_sessions_workspace_integration_idx" ON "browser_sessions" USING btree ("workspace_integration_id");--> statement-breakpoint
CREATE INDEX "browser_sessions_persistence_lookup_idx" ON "browser_sessions" USING btree ("org_id","workspace_id","workspace_integration_id","persistence_key","status");