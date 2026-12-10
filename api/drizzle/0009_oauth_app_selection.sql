DROP INDEX IF EXISTS "oauth_apps_org_integration_idx";--> statement-breakpoint
CREATE INDEX "oauth_apps_org_integration_idx" ON "oauth_apps" USING btree ("org_id","integration_name");--> statement-breakpoint
CREATE UNIQUE INDEX "oauth_apps_org_integration_client_idx" ON "oauth_apps" USING btree ("org_id","integration_name","client_id");
