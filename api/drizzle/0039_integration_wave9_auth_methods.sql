WITH wave9_auth(integration_name, auth_method_key) AS (
  VALUES
    ('autodesk-construction-cloud', 'oauth2'),
    ('bitpay', 'custom_auth'),
    ('cashfree', 'custom_auth'),
    ('circle-mint', 'custom_auth'),
    ('coingate', 'custom_auth'),
    ('fireblocks', 'custom_auth'),
    ('givebutter', 'api_key'),
    ('healthie', 'custom_auth'),
    ('iyzico', 'custom_auth'),
    ('jobnimbus', 'api_key'),
    ('jobtread', 'custom_auth'),
    ('kickserv', 'custom_auth'),
    ('lawpay', 'oauth2'),
    ('lofty', 'custom_auth'),
    ('midtrans', 'custom_auth'),
    ('neoncrm', 'basic_auth'),
    ('nowpayments', 'api_key'),
    ('payu-europe', 'oauth2'),
    ('pike13', 'oauth2'),
    ('raisely', 'api_key'),
    ('real-geeks', 'custom_auth'),
    ('service-fusion', 'oauth2'),
    ('vagaro', 'custom_auth'),
    ('workiz', 'custom_auth')
)
UPDATE "workspace_integrations" wi
SET
  "auth_method_key" = wave9_auth.auth_method_key,
  "oauth_app_mode" = CASE WHEN wave9_auth.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END,
  "oauth_app_id" = NULL
FROM wave9_auth
WHERE wi."integration_name" = wave9_auth.integration_name;--> statement-breakpoint

WITH wave9_auth(integration_name, auth_method_key) AS (
  VALUES
    ('autodesk-construction-cloud', 'oauth2'),
    ('bitpay', 'custom_auth'),
    ('cashfree', 'custom_auth'),
    ('circle-mint', 'custom_auth'),
    ('coingate', 'custom_auth'),
    ('fireblocks', 'custom_auth'),
    ('givebutter', 'api_key'),
    ('healthie', 'custom_auth'),
    ('iyzico', 'custom_auth'),
    ('jobnimbus', 'api_key'),
    ('jobtread', 'custom_auth'),
    ('kickserv', 'custom_auth'),
    ('lawpay', 'oauth2'),
    ('lofty', 'custom_auth'),
    ('midtrans', 'custom_auth'),
    ('neoncrm', 'basic_auth'),
    ('nowpayments', 'api_key'),
    ('payu-europe', 'oauth2'),
    ('pike13', 'oauth2'),
    ('raisely', 'api_key'),
    ('real-geeks', 'custom_auth'),
    ('service-fusion', 'oauth2'),
    ('vagaro', 'custom_auth'),
    ('workiz', 'custom_auth')
)
UPDATE "connect_sessions" cs
SET
  "auth_method_key" = wave9_auth.auth_method_key,
  "oauth_app_mode" = CASE WHEN wave9_auth.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END,
  "oauth_app_id" = NULL
FROM wave9_auth
WHERE cs."integration_name" = wave9_auth.integration_name;--> statement-breakpoint

WITH wave9_auth(integration_name, auth_method_key) AS (
  VALUES
    ('autodesk-construction-cloud', 'oauth2'),
    ('bitpay', 'custom_auth'),
    ('cashfree', 'custom_auth'),
    ('circle-mint', 'custom_auth'),
    ('coingate', 'custom_auth'),
    ('fireblocks', 'custom_auth'),
    ('givebutter', 'api_key'),
    ('healthie', 'custom_auth'),
    ('iyzico', 'custom_auth'),
    ('jobnimbus', 'api_key'),
    ('jobtread', 'custom_auth'),
    ('kickserv', 'custom_auth'),
    ('lawpay', 'oauth2'),
    ('lofty', 'custom_auth'),
    ('midtrans', 'custom_auth'),
    ('neoncrm', 'basic_auth'),
    ('nowpayments', 'api_key'),
    ('payu-europe', 'oauth2'),
    ('pike13', 'oauth2'),
    ('raisely', 'api_key'),
    ('real-geeks', 'custom_auth'),
    ('service-fusion', 'oauth2'),
    ('vagaro', 'custom_auth'),
    ('workiz', 'custom_auth')
)
UPDATE "connections" c
SET "auth_method_key" = wave9_auth.auth_method_key
FROM wave9_auth
WHERE c."integration_name" = wave9_auth.integration_name;--> statement-breakpoint
