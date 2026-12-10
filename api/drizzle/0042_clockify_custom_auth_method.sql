UPDATE "workspace_integrations"
SET
  "auth_method_key" = 'custom_auth',
  "oauth_app_mode" = NULL,
  "oauth_app_id" = NULL
WHERE "integration_name" = 'clockify';--> statement-breakpoint

UPDATE "connect_sessions"
SET
  "auth_method_key" = 'custom_auth',
  "oauth_app_mode" = NULL,
  "oauth_app_id" = NULL
WHERE "integration_name" = 'clockify';--> statement-breakpoint

UPDATE "connections"
SET "auth_method_key" = 'custom_auth'
WHERE "integration_name" = 'clockify';--> statement-breakpoint
