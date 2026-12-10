ALTER TABLE "connect_sessions"
ADD COLUMN IF NOT EXISTS "workspace_integration_strategy" "connection_strategy",
ADD COLUMN IF NOT EXISTS "workspace_integration_connection_id" uuid;
