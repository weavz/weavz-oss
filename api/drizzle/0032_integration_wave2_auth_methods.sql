WITH wave2_auth(integration_name, auth_method_key) AS (
  VALUES
    ('algolia', 'custom_auth'),
    ('amplitude', 'custom_auth'),
    ('fillout-forms', 'custom_auth'),
    ('mailgun', 'custom_auth'),
    ('meilisearch', 'custom_auth'),
    ('mixpanel', 'custom_auth'),
    ('new-relic', 'custom_auth'),
    ('opsgenie', 'custom_auth'),
    ('paddle', 'custom_auth'),
    ('plausible', 'custom_auth'),
    ('posthog', 'custom_auth'),
    ('postmark', 'custom_auth'),
    ('sendgrid', 'custom_auth'),
    ('typesense', 'custom_auth'),
    ('workable', 'custom_auth')
)
UPDATE "workspace_integrations" wi
SET
  "auth_method_key" = wave2_auth.auth_method_key,
  "oauth_app_mode" = NULL,
  "oauth_app_id" = NULL
FROM wave2_auth
WHERE wi."integration_name" = wave2_auth.integration_name;--> statement-breakpoint

WITH wave2_auth(integration_name, auth_method_key) AS (
  VALUES
    ('algolia', 'custom_auth'),
    ('amplitude', 'custom_auth'),
    ('fillout-forms', 'custom_auth'),
    ('mailgun', 'custom_auth'),
    ('meilisearch', 'custom_auth'),
    ('mixpanel', 'custom_auth'),
    ('new-relic', 'custom_auth'),
    ('opsgenie', 'custom_auth'),
    ('paddle', 'custom_auth'),
    ('plausible', 'custom_auth'),
    ('posthog', 'custom_auth'),
    ('postmark', 'custom_auth'),
    ('sendgrid', 'custom_auth'),
    ('typesense', 'custom_auth'),
    ('workable', 'custom_auth')
)
UPDATE "connect_sessions" cs
SET
  "auth_method_key" = wave2_auth.auth_method_key,
  "oauth_app_mode" = NULL,
  "oauth_app_id" = NULL
FROM wave2_auth
WHERE cs."integration_name" = wave2_auth.integration_name;--> statement-breakpoint

WITH wave2_auth(integration_name, auth_method_key) AS (
  VALUES
    ('algolia', 'custom_auth'),
    ('amplitude', 'custom_auth'),
    ('fillout-forms', 'custom_auth'),
    ('mailgun', 'custom_auth'),
    ('meilisearch', 'custom_auth'),
    ('mixpanel', 'custom_auth'),
    ('new-relic', 'custom_auth'),
    ('opsgenie', 'custom_auth'),
    ('paddle', 'custom_auth'),
    ('plausible', 'custom_auth'),
    ('posthog', 'custom_auth'),
    ('postmark', 'custom_auth'),
    ('sendgrid', 'custom_auth'),
    ('typesense', 'custom_auth'),
    ('workable', 'custom_auth')
)
UPDATE "connections" c
SET "auth_method_key" = wave2_auth.auth_method_key
FROM wave2_auth
WHERE c."integration_name" = wave2_auth.integration_name;--> statement-breakpoint
