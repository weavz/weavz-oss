WITH wave3_auth(integration_name, auth_method_key) AS (
  VALUES
    ('authorize-net', 'custom_auth'),
    ('aws-secrets-manager', 'custom_auth'),
    ('aws-sts', 'custom_auth'),
    ('braze', 'custom_auth'),
    ('braintree', 'custom_auth'),
    ('clickhouse', 'custom_auth'),
    ('clerk', 'api_key'),
    ('cognism', 'api_key'),
    ('common-room', 'api_key'),
    ('culture-amp', 'custom_auth'),
    ('dbt-cloud', 'custom_auth'),
    ('deputy', 'oauth2'),
    ('documenso', 'custom_auth'),
    ('docuseal', 'custom_auth'),
    ('expensify', 'custom_auth'),
    ('fivetran', 'custom_auth'),
    ('gocardless', 'oauth2'),
    ('guru', 'basic_auth'),
    ('hex', 'custom_auth'),
    ('iterable', 'custom_auth'),
    ('launchdarkly', 'custom_auth'),
    ('mercado-pago', 'api_key'),
    ('mercury', 'custom_auth'),
    ('microsoft-entra-id', 'oauth2'),
    ('omnisend', 'api_key'),
    ('ortto', 'custom_auth'),
    ('paystack', 'api_key'),
    ('ramp', 'oauth2'),
    ('redis-cloud', 'custom_auth'),
    ('remote', 'oauth2'),
    ('reply-io', 'api_key'),
    ('similarweb', 'api_key'),
    ('slab', 'api_key'),
    ('statsig', 'custom_auth'),
    ('ukg', 'custom_auth')
)
UPDATE "workspace_integrations" wi
SET
  "auth_method_key" = wave3_auth.auth_method_key,
  "oauth_app_mode" = CASE WHEN wave3_auth.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END,
  "oauth_app_id" = NULL
FROM wave3_auth
WHERE wi."integration_name" = wave3_auth.integration_name;--> statement-breakpoint

WITH wave3_auth(integration_name, auth_method_key) AS (
  VALUES
    ('authorize-net', 'custom_auth'),
    ('aws-secrets-manager', 'custom_auth'),
    ('aws-sts', 'custom_auth'),
    ('braze', 'custom_auth'),
    ('braintree', 'custom_auth'),
    ('clickhouse', 'custom_auth'),
    ('clerk', 'api_key'),
    ('cognism', 'api_key'),
    ('common-room', 'api_key'),
    ('culture-amp', 'custom_auth'),
    ('dbt-cloud', 'custom_auth'),
    ('deputy', 'oauth2'),
    ('documenso', 'custom_auth'),
    ('docuseal', 'custom_auth'),
    ('expensify', 'custom_auth'),
    ('fivetran', 'custom_auth'),
    ('gocardless', 'oauth2'),
    ('guru', 'basic_auth'),
    ('hex', 'custom_auth'),
    ('iterable', 'custom_auth'),
    ('launchdarkly', 'custom_auth'),
    ('mercado-pago', 'api_key'),
    ('mercury', 'custom_auth'),
    ('microsoft-entra-id', 'oauth2'),
    ('omnisend', 'api_key'),
    ('ortto', 'custom_auth'),
    ('paystack', 'api_key'),
    ('ramp', 'oauth2'),
    ('redis-cloud', 'custom_auth'),
    ('remote', 'oauth2'),
    ('reply-io', 'api_key'),
    ('similarweb', 'api_key'),
    ('slab', 'api_key'),
    ('statsig', 'custom_auth'),
    ('ukg', 'custom_auth')
)
UPDATE "connect_sessions" cs
SET
  "auth_method_key" = wave3_auth.auth_method_key,
  "oauth_app_mode" = CASE WHEN wave3_auth.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END,
  "oauth_app_id" = NULL
FROM wave3_auth
WHERE cs."integration_name" = wave3_auth.integration_name;--> statement-breakpoint

WITH wave3_auth(integration_name, auth_method_key) AS (
  VALUES
    ('authorize-net', 'custom_auth'),
    ('aws-secrets-manager', 'custom_auth'),
    ('aws-sts', 'custom_auth'),
    ('braze', 'custom_auth'),
    ('braintree', 'custom_auth'),
    ('clickhouse', 'custom_auth'),
    ('clerk', 'api_key'),
    ('cognism', 'api_key'),
    ('common-room', 'api_key'),
    ('culture-amp', 'custom_auth'),
    ('dbt-cloud', 'custom_auth'),
    ('deputy', 'oauth2'),
    ('documenso', 'custom_auth'),
    ('docuseal', 'custom_auth'),
    ('expensify', 'custom_auth'),
    ('fivetran', 'custom_auth'),
    ('gocardless', 'oauth2'),
    ('guru', 'basic_auth'),
    ('hex', 'custom_auth'),
    ('iterable', 'custom_auth'),
    ('launchdarkly', 'custom_auth'),
    ('mercado-pago', 'api_key'),
    ('mercury', 'custom_auth'),
    ('microsoft-entra-id', 'oauth2'),
    ('omnisend', 'api_key'),
    ('ortto', 'custom_auth'),
    ('paystack', 'api_key'),
    ('ramp', 'oauth2'),
    ('redis-cloud', 'custom_auth'),
    ('remote', 'oauth2'),
    ('reply-io', 'api_key'),
    ('similarweb', 'api_key'),
    ('slab', 'api_key'),
    ('statsig', 'custom_auth'),
    ('ukg', 'custom_auth')
)
UPDATE "connections" c
SET "auth_method_key" = wave3_auth.auth_method_key
FROM wave3_auth
WHERE c."integration_name" = wave3_auth.integration_name;--> statement-breakpoint
