DELETE FROM "oauth_apps" a
USING "oauth_apps" b
WHERE a."org_id" IS NULL
  AND b."org_id" IS NULL
  AND a."integration_name" = b."integration_name"
  AND a."client_id" = b."client_id"
  AND a."created_at" < b."created_at";--> statement-breakpoint
CREATE UNIQUE INDEX "oauth_apps_platform_integration_client_idx" ON "oauth_apps" USING btree ("integration_name","client_id") WHERE "org_id" IS NULL;
