WITH wave6_auth(integration_name, auth_method_key) AS (
  VALUES
    ('aws-appconfig', 'custom_auth'),
    ('aws-codepipeline', 'custom_auth'),
    ('bright-data', 'api_key'),
    ('firehydrant', 'api_key'),
    ('homebase', 'api_key'),
    ('jira-service-management', 'custom_auth'),
    ('mandrill', 'api_key'),
    ('netlify', 'api_key'),
    ('pandadoc', 'api_key'),
    ('rootly', 'api_key'),
    ('statuspage', 'api_key'),
    ('tenable', 'custom_auth')
)
UPDATE "workspace_integrations" wi
SET
  "auth_method_key" = wave6_auth.auth_method_key,
  "oauth_app_mode" = NULL,
  "oauth_app_id" = NULL
FROM wave6_auth
WHERE wi."integration_name" = wave6_auth.integration_name;--> statement-breakpoint

WITH wave6_auth(integration_name, auth_method_key) AS (
  VALUES
    ('aws-appconfig', 'custom_auth'),
    ('aws-codepipeline', 'custom_auth'),
    ('bright-data', 'api_key'),
    ('firehydrant', 'api_key'),
    ('homebase', 'api_key'),
    ('jira-service-management', 'custom_auth'),
    ('mandrill', 'api_key'),
    ('netlify', 'api_key'),
    ('pandadoc', 'api_key'),
    ('rootly', 'api_key'),
    ('statuspage', 'api_key'),
    ('tenable', 'custom_auth')
)
UPDATE "connect_sessions" cs
SET
  "auth_method_key" = wave6_auth.auth_method_key,
  "oauth_app_mode" = NULL,
  "oauth_app_id" = NULL
FROM wave6_auth
WHERE cs."integration_name" = wave6_auth.integration_name;--> statement-breakpoint

WITH wave6_auth(integration_name, auth_method_key) AS (
  VALUES
    ('aws-appconfig', 'custom_auth'),
    ('aws-codepipeline', 'custom_auth'),
    ('bright-data', 'api_key'),
    ('firehydrant', 'api_key'),
    ('homebase', 'api_key'),
    ('jira-service-management', 'custom_auth'),
    ('mandrill', 'api_key'),
    ('netlify', 'api_key'),
    ('pandadoc', 'api_key'),
    ('rootly', 'api_key'),
    ('statuspage', 'api_key'),
    ('tenable', 'custom_auth')
)
UPDATE "connections" c
SET "auth_method_key" = wave6_auth.auth_method_key
FROM wave6_auth
WHERE c."integration_name" = wave6_auth.integration_name;--> statement-breakpoint
