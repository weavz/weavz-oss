WITH wave8_auth(integration_name, auth_method_key) AS (
  VALUES
    ('alchemy', 'custom_auth'),
    ('amilia', 'custom_auth'),
    ('binance-pay', 'custom_auth'),
    ('boulevard', 'custom_auth'),
    ('cliniko', 'custom_auth'),
    ('coinbase-business', 'api_key'),
    ('dlocal', 'custom_auth'),
    ('etherscan', 'custom_auth'),
    ('fieldpulse', 'api_key'),
    ('flutterwave', 'oauth2'),
    ('gymmaster', 'custom_auth'),
    ('helius', 'custom_auth'),
    ('little-green-light', 'api_key'),
    ('lodgify', 'api_key'),
    ('moralis', 'custom_auth'),
    ('mpesa-daraja', 'custom_auth'),
    ('nowcerts', 'custom_auth'),
    ('open-dental', 'custom_auth'),
    ('ownerrez', 'oauth2'),
    ('paymongo', 'api_key'),
    ('phorest', 'custom_auth'),
    ('picpay', 'oauth2'),
    ('practice-panther', 'oauth2'),
    ('procare-online', 'oauth2'),
    ('servicem8', 'oauth2'),
    ('wodify', 'api_key'),
    ('xendit', 'custom_auth'),
    ('zenoti', 'custom_auth')
)
UPDATE "workspace_integrations" wi
SET
  "auth_method_key" = wave8_auth.auth_method_key,
  "oauth_app_mode" = CASE WHEN wave8_auth.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END,
  "oauth_app_id" = NULL
FROM wave8_auth
WHERE wi."integration_name" = wave8_auth.integration_name;--> statement-breakpoint

WITH wave8_auth(integration_name, auth_method_key) AS (
  VALUES
    ('alchemy', 'custom_auth'),
    ('amilia', 'custom_auth'),
    ('binance-pay', 'custom_auth'),
    ('boulevard', 'custom_auth'),
    ('cliniko', 'custom_auth'),
    ('coinbase-business', 'api_key'),
    ('dlocal', 'custom_auth'),
    ('etherscan', 'custom_auth'),
    ('fieldpulse', 'api_key'),
    ('flutterwave', 'oauth2'),
    ('gymmaster', 'custom_auth'),
    ('helius', 'custom_auth'),
    ('little-green-light', 'api_key'),
    ('lodgify', 'api_key'),
    ('moralis', 'custom_auth'),
    ('mpesa-daraja', 'custom_auth'),
    ('nowcerts', 'custom_auth'),
    ('open-dental', 'custom_auth'),
    ('ownerrez', 'oauth2'),
    ('paymongo', 'api_key'),
    ('phorest', 'custom_auth'),
    ('picpay', 'oauth2'),
    ('practice-panther', 'oauth2'),
    ('procare-online', 'oauth2'),
    ('servicem8', 'oauth2'),
    ('wodify', 'api_key'),
    ('xendit', 'custom_auth'),
    ('zenoti', 'custom_auth')
)
UPDATE "connect_sessions" cs
SET
  "auth_method_key" = wave8_auth.auth_method_key,
  "oauth_app_mode" = CASE WHEN wave8_auth.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END,
  "oauth_app_id" = NULL
FROM wave8_auth
WHERE cs."integration_name" = wave8_auth.integration_name;--> statement-breakpoint

WITH wave8_auth(integration_name, auth_method_key) AS (
  VALUES
    ('alchemy', 'custom_auth'),
    ('amilia', 'custom_auth'),
    ('binance-pay', 'custom_auth'),
    ('boulevard', 'custom_auth'),
    ('cliniko', 'custom_auth'),
    ('coinbase-business', 'api_key'),
    ('dlocal', 'custom_auth'),
    ('etherscan', 'custom_auth'),
    ('fieldpulse', 'api_key'),
    ('flutterwave', 'oauth2'),
    ('gymmaster', 'custom_auth'),
    ('helius', 'custom_auth'),
    ('little-green-light', 'api_key'),
    ('lodgify', 'api_key'),
    ('moralis', 'custom_auth'),
    ('mpesa-daraja', 'custom_auth'),
    ('nowcerts', 'custom_auth'),
    ('open-dental', 'custom_auth'),
    ('ownerrez', 'oauth2'),
    ('paymongo', 'api_key'),
    ('phorest', 'custom_auth'),
    ('picpay', 'oauth2'),
    ('practice-panther', 'oauth2'),
    ('procare-online', 'oauth2'),
    ('servicem8', 'oauth2'),
    ('wodify', 'api_key'),
    ('xendit', 'custom_auth'),
    ('zenoti', 'custom_auth')
)
UPDATE "connections" c
SET "auth_method_key" = wave8_auth.auth_method_key
FROM wave8_auth
WHERE c."integration_name" = wave8_auth.integration_name;--> statement-breakpoint
