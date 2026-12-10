ALTER TYPE "browser_backend" ADD VALUE IF NOT EXISTS 'chrome_extension';
--> statement-breakpoint
UPDATE "workspace_integrations"
SET "settings" = jsonb_set(
  COALESCE("settings", '{}'::jsonb),
  '{localBrowser}',
  '{"runtime":"managed_profile"}'::jsonb,
  true
)
WHERE "integration_name" = 'agent-local-browser-control'
  AND NOT (COALESCE("settings", '{}'::jsonb) ? 'localBrowser');
