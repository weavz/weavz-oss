WITH wave7_auth(integration_name, auth_method_key) AS (
  VALUES
    ('1password', 'custom_auth'),
    ('acumatica', 'custom_auth'),
    ('adobe-express', 'oauth2'),
    ('apache-superset', 'custom_auth'),
    ('attentive', 'api_key'),
    ('bitwarden', 'oauth2'),
    ('clover', 'oauth2'),
    ('drip', 'custom_auth'),
    ('duo', 'custom_auth'),
    ('imgix', 'custom_auth'),
    ('jamf', 'custom_auth'),
    ('lightspeed-retail', 'oauth2'),
    ('looker', 'custom_auth'),
    ('luma', 'api_key'),
    ('mode', 'custom_auth'),
    ('myob', 'oauth2'),
    ('onelogin', 'oauth2'),
    ('opensearch', 'custom_auth'),
    ('prometheus', 'custom_auth'),
    ('redpanda', 'oauth2'),
    ('sage-accounting', 'oauth2'),
    ('sage-intacct', 'oauth2'),
    ('sap-successfactors', 'custom_auth'),
    ('splunk', 'custom_auth'),
    ('splunk-on-call', 'custom_auth'),
    ('tableau', 'custom_auth'),
    ('tidio', 'custom_auth'),
    ('trello', 'custom_auth'),
    ('wistia', 'api_key')
)
UPDATE "workspace_integrations" wi
SET
  "auth_method_key" = wave7_auth.auth_method_key,
  "oauth_app_mode" = CASE WHEN wave7_auth.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END,
  "oauth_app_id" = NULL
FROM wave7_auth
WHERE wi."integration_name" = wave7_auth.integration_name;--> statement-breakpoint

WITH wave7_auth(integration_name, auth_method_key) AS (
  VALUES
    ('1password', 'custom_auth'),
    ('acumatica', 'custom_auth'),
    ('adobe-express', 'oauth2'),
    ('apache-superset', 'custom_auth'),
    ('attentive', 'api_key'),
    ('bitwarden', 'oauth2'),
    ('clover', 'oauth2'),
    ('drip', 'custom_auth'),
    ('duo', 'custom_auth'),
    ('imgix', 'custom_auth'),
    ('jamf', 'custom_auth'),
    ('lightspeed-retail', 'oauth2'),
    ('looker', 'custom_auth'),
    ('luma', 'api_key'),
    ('mode', 'custom_auth'),
    ('myob', 'oauth2'),
    ('onelogin', 'oauth2'),
    ('opensearch', 'custom_auth'),
    ('prometheus', 'custom_auth'),
    ('redpanda', 'oauth2'),
    ('sage-accounting', 'oauth2'),
    ('sage-intacct', 'oauth2'),
    ('sap-successfactors', 'custom_auth'),
    ('splunk', 'custom_auth'),
    ('splunk-on-call', 'custom_auth'),
    ('tableau', 'custom_auth'),
    ('tidio', 'custom_auth'),
    ('trello', 'custom_auth'),
    ('wistia', 'api_key')
)
UPDATE "connect_sessions" cs
SET
  "auth_method_key" = wave7_auth.auth_method_key,
  "oauth_app_mode" = CASE WHEN wave7_auth.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END,
  "oauth_app_id" = NULL
FROM wave7_auth
WHERE cs."integration_name" = wave7_auth.integration_name;--> statement-breakpoint

WITH wave7_auth(integration_name, auth_method_key) AS (
  VALUES
    ('1password', 'custom_auth'),
    ('acumatica', 'custom_auth'),
    ('adobe-express', 'oauth2'),
    ('apache-superset', 'custom_auth'),
    ('attentive', 'api_key'),
    ('bitwarden', 'oauth2'),
    ('clover', 'oauth2'),
    ('drip', 'custom_auth'),
    ('duo', 'custom_auth'),
    ('imgix', 'custom_auth'),
    ('jamf', 'custom_auth'),
    ('lightspeed-retail', 'oauth2'),
    ('looker', 'custom_auth'),
    ('luma', 'api_key'),
    ('mode', 'custom_auth'),
    ('myob', 'oauth2'),
    ('onelogin', 'oauth2'),
    ('opensearch', 'custom_auth'),
    ('prometheus', 'custom_auth'),
    ('redpanda', 'oauth2'),
    ('sage-accounting', 'oauth2'),
    ('sage-intacct', 'oauth2'),
    ('sap-successfactors', 'custom_auth'),
    ('splunk', 'custom_auth'),
    ('splunk-on-call', 'custom_auth'),
    ('tableau', 'custom_auth'),
    ('tidio', 'custom_auth'),
    ('trello', 'custom_auth'),
    ('wistia', 'api_key')
)
UPDATE "connections" c
SET "auth_method_key" = wave7_auth.auth_method_key
FROM wave7_auth
WHERE c."integration_name" = wave7_auth.integration_name;--> statement-breakpoint
