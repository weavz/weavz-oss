WITH wave5_auth(integration_name, auth_method_key) AS (
  VALUES
    ('adobe-workfront', 'custom_auth'),
    ('agentmail', 'api_key'),
    ('airops', 'api_key'),
    ('attention', 'custom_auth'),
    ('aws-athena', 'custom_auth'),
    ('aws-cloudformation', 'custom_auth'),
    ('aws-iam', 'custom_auth'),
    ('aws-identity-center', 'custom_auth'),
    ('aws-rds-data', 'custom_auth'),
    ('clarify', 'api_key'),
    ('flagsmith', 'custom_auth'),
    ('grain', 'custom_auth'),
    ('growthbook', 'custom_auth'),
    ('payhawk', 'custom_auth'),
    ('aiera', 'api_key'),
    ('airweave', 'api_key'),
    ('aws-textract', 'custom_auth'),
    ('bigdata-com', 'api_key'),
    ('bitly', 'api_key'),
    ('blockscout', 'custom_auth'),
    ('brandfetch', 'custom_auth'),
    ('candid', 'custom_auth'),
    ('courtlistener', 'api_key'),
    ('context-dev', 'api_key'),
    ('convex', 'custom_auth'),
    ('devrev', 'api_key'),
    ('pylon', 'api_key'),
    ('quartr', 'api_key'),
    ('reducto', 'api_key'),
    ('revenuecat', 'api_key')
)
UPDATE "workspace_integrations" wi
SET
  "auth_method_key" = wave5_auth.auth_method_key,
  "oauth_app_mode" = NULL,
  "oauth_app_id" = NULL
FROM wave5_auth
WHERE wi."integration_name" = wave5_auth.integration_name;--> statement-breakpoint

WITH wave5_auth(integration_name, auth_method_key) AS (
  VALUES
    ('adobe-workfront', 'custom_auth'),
    ('agentmail', 'api_key'),
    ('airops', 'api_key'),
    ('attention', 'custom_auth'),
    ('aws-athena', 'custom_auth'),
    ('aws-cloudformation', 'custom_auth'),
    ('aws-iam', 'custom_auth'),
    ('aws-identity-center', 'custom_auth'),
    ('aws-rds-data', 'custom_auth'),
    ('clarify', 'api_key'),
    ('flagsmith', 'custom_auth'),
    ('grain', 'custom_auth'),
    ('growthbook', 'custom_auth'),
    ('payhawk', 'custom_auth'),
    ('aiera', 'api_key'),
    ('airweave', 'api_key'),
    ('aws-textract', 'custom_auth'),
    ('bigdata-com', 'api_key'),
    ('bitly', 'api_key'),
    ('blockscout', 'custom_auth'),
    ('brandfetch', 'custom_auth'),
    ('candid', 'custom_auth'),
    ('courtlistener', 'api_key'),
    ('context-dev', 'api_key'),
    ('convex', 'custom_auth'),
    ('devrev', 'api_key'),
    ('pylon', 'api_key'),
    ('quartr', 'api_key'),
    ('reducto', 'api_key'),
    ('revenuecat', 'api_key')
)
UPDATE "connect_sessions" cs
SET
  "auth_method_key" = wave5_auth.auth_method_key,
  "oauth_app_mode" = NULL,
  "oauth_app_id" = NULL
FROM wave5_auth
WHERE cs."integration_name" = wave5_auth.integration_name;--> statement-breakpoint

WITH wave5_auth(integration_name, auth_method_key) AS (
  VALUES
    ('adobe-workfront', 'custom_auth'),
    ('agentmail', 'api_key'),
    ('airops', 'api_key'),
    ('attention', 'custom_auth'),
    ('aws-athena', 'custom_auth'),
    ('aws-cloudformation', 'custom_auth'),
    ('aws-iam', 'custom_auth'),
    ('aws-identity-center', 'custom_auth'),
    ('aws-rds-data', 'custom_auth'),
    ('clarify', 'api_key'),
    ('flagsmith', 'custom_auth'),
    ('grain', 'custom_auth'),
    ('growthbook', 'custom_auth'),
    ('payhawk', 'custom_auth'),
    ('aiera', 'api_key'),
    ('airweave', 'api_key'),
    ('aws-textract', 'custom_auth'),
    ('bigdata-com', 'api_key'),
    ('bitly', 'api_key'),
    ('blockscout', 'custom_auth'),
    ('brandfetch', 'custom_auth'),
    ('candid', 'custom_auth'),
    ('courtlistener', 'api_key'),
    ('context-dev', 'api_key'),
    ('convex', 'custom_auth'),
    ('devrev', 'api_key'),
    ('pylon', 'api_key'),
    ('quartr', 'api_key'),
    ('reducto', 'api_key'),
    ('revenuecat', 'api_key')
)
UPDATE "connections" c
SET "auth_method_key" = wave5_auth.auth_method_key
FROM wave5_auth
WHERE c."integration_name" = wave5_auth.integration_name;--> statement-breakpoint
