ALTER TABLE "workspace_integrations" ADD COLUMN "settings" jsonb DEFAULT '{}'::jsonb NOT NULL;
