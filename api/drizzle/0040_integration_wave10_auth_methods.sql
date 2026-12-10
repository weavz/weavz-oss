WITH wave10_auth(integration_name, auth_method_key) AS (
  VALUES
    ('blackboard', 'oauth2'),
    ('bring', 'custom_auth'),
    ('canvas-medical', 'oauth2'),
    ('clubready', 'custom_auth'),
    ('d2l-brightspace', 'oauth2'),
    ('digitail', 'oauth2'),
    ('easyship', 'oauth2'),
    ('elation-health', 'oauth2'),
    ('fergus', 'oauth2'),
    ('fieldroutes', 'custom_auth'),
    ('glofox', 'custom_auth'),
    ('mercado-libre', 'oauth2'),
    ('momence', 'oauth2'),
    ('moonpay', 'custom_auth'),
    ('nuvemshop', 'oauth2'),
    ('ramp-network', 'custom_auth'),
    ('salla', 'oauth2'),
    ('sendcloud', 'custom_auth'),
    ('service-titan', 'oauth2'),
    ('transak', 'custom_auth'),
    ('vetspire', 'api_key'),
    ('yellow-card', 'custom_auth'),
    ('zid', 'custom_auth')
)
UPDATE "workspace_integrations" wi
SET
  "auth_method_key" = wave10_auth.auth_method_key,
  "oauth_app_mode" = CASE WHEN wave10_auth.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END,
  "oauth_app_id" = NULL
FROM wave10_auth
WHERE wi."integration_name" = wave10_auth.integration_name;--> statement-breakpoint

WITH wave10_auth(integration_name, auth_method_key) AS (
  VALUES
    ('blackboard', 'oauth2'),
    ('bring', 'custom_auth'),
    ('canvas-medical', 'oauth2'),
    ('clubready', 'custom_auth'),
    ('d2l-brightspace', 'oauth2'),
    ('digitail', 'oauth2'),
    ('easyship', 'oauth2'),
    ('elation-health', 'oauth2'),
    ('fergus', 'oauth2'),
    ('fieldroutes', 'custom_auth'),
    ('glofox', 'custom_auth'),
    ('mercado-libre', 'oauth2'),
    ('momence', 'oauth2'),
    ('moonpay', 'custom_auth'),
    ('nuvemshop', 'oauth2'),
    ('ramp-network', 'custom_auth'),
    ('salla', 'oauth2'),
    ('sendcloud', 'custom_auth'),
    ('service-titan', 'oauth2'),
    ('transak', 'custom_auth'),
    ('vetspire', 'api_key'),
    ('yellow-card', 'custom_auth'),
    ('zid', 'custom_auth')
)
UPDATE "connect_sessions" cs
SET
  "auth_method_key" = wave10_auth.auth_method_key,
  "oauth_app_mode" = CASE WHEN wave10_auth.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END,
  "oauth_app_id" = NULL
FROM wave10_auth
WHERE cs."integration_name" = wave10_auth.integration_name;--> statement-breakpoint

WITH wave10_auth(integration_name, auth_method_key) AS (
  VALUES
    ('blackboard', 'oauth2'),
    ('bring', 'custom_auth'),
    ('canvas-medical', 'oauth2'),
    ('clubready', 'custom_auth'),
    ('d2l-brightspace', 'oauth2'),
    ('digitail', 'oauth2'),
    ('easyship', 'oauth2'),
    ('elation-health', 'oauth2'),
    ('fergus', 'oauth2'),
    ('fieldroutes', 'custom_auth'),
    ('glofox', 'custom_auth'),
    ('mercado-libre', 'oauth2'),
    ('momence', 'oauth2'),
    ('moonpay', 'custom_auth'),
    ('nuvemshop', 'oauth2'),
    ('ramp-network', 'custom_auth'),
    ('salla', 'oauth2'),
    ('sendcloud', 'custom_auth'),
    ('service-titan', 'oauth2'),
    ('transak', 'custom_auth'),
    ('vetspire', 'api_key'),
    ('yellow-card', 'custom_auth'),
    ('zid', 'custom_auth')
)
UPDATE "connections" c
SET "auth_method_key" = wave10_auth.auth_method_key
FROM wave10_auth
WHERE c."integration_name" = wave10_auth.integration_name;--> statement-breakpoint
