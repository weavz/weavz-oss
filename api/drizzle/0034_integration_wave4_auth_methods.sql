WITH wave4_auth(integration_name, auth_method_key) AS (
  VALUES
    ('aha', 'custom_auth'),
    ('aiven', 'custom_auth'),
    ('avalara', 'custom_auth'),
    ('aws-cloudwatch', 'custom_auth'),
    ('aws-dynamodb', 'custom_auth'),
    ('aws-eventbridge', 'custom_auth'),
    ('aws-lambda', 'custom_auth'),
    ('aws-sns', 'custom_auth'),
    ('canny', 'api_key'),
    ('cartesia', 'api_key'),
    ('census', 'custom_auth'),
    ('confluent-cloud', 'custom_auth'),
    ('crowdin', 'custom_auth'),
    ('dataforseo', 'custom_auth'),
    ('doppler', 'api_key'),
    ('fal-ai', 'api_key'),
    ('fireworks-ai', 'api_key'),
    ('hightouch', 'custom_auth'),
    ('honeycomb', 'custom_auth'),
    ('hume-ai', 'api_key'),
    ('influxdb', 'custom_auth'),
    ('lokalise', 'api_key'),
    ('phrase', 'custom_auth'),
    ('printful', 'api_key'),
    ('printify', 'api_key'),
    ('productboard', 'api_key'),
    ('productlane', 'api_key'),
    ('rudderstack', 'custom_auth'),
    ('scrapingbee', 'api_key'),
    ('semgrep', 'api_key'),
    ('serpapi', 'api_key'),
    ('shortcut', 'api_key'),
    ('taxjar', 'custom_auth'),
    ('timescale', 'custom_auth'),
    ('zyte', 'api_key')
)
UPDATE "workspace_integrations" wi
SET
  "auth_method_key" = wave4_auth.auth_method_key,
  "oauth_app_mode" = NULL,
  "oauth_app_id" = NULL
FROM wave4_auth
WHERE wi."integration_name" = wave4_auth.integration_name;--> statement-breakpoint

WITH wave4_auth(integration_name, auth_method_key) AS (
  VALUES
    ('aha', 'custom_auth'),
    ('aiven', 'custom_auth'),
    ('avalara', 'custom_auth'),
    ('aws-cloudwatch', 'custom_auth'),
    ('aws-dynamodb', 'custom_auth'),
    ('aws-eventbridge', 'custom_auth'),
    ('aws-lambda', 'custom_auth'),
    ('aws-sns', 'custom_auth'),
    ('canny', 'api_key'),
    ('cartesia', 'api_key'),
    ('census', 'custom_auth'),
    ('confluent-cloud', 'custom_auth'),
    ('crowdin', 'custom_auth'),
    ('dataforseo', 'custom_auth'),
    ('doppler', 'api_key'),
    ('fal-ai', 'api_key'),
    ('fireworks-ai', 'api_key'),
    ('hightouch', 'custom_auth'),
    ('honeycomb', 'custom_auth'),
    ('hume-ai', 'api_key'),
    ('influxdb', 'custom_auth'),
    ('lokalise', 'api_key'),
    ('phrase', 'custom_auth'),
    ('printful', 'api_key'),
    ('printify', 'api_key'),
    ('productboard', 'api_key'),
    ('productlane', 'api_key'),
    ('rudderstack', 'custom_auth'),
    ('scrapingbee', 'api_key'),
    ('semgrep', 'api_key'),
    ('serpapi', 'api_key'),
    ('shortcut', 'api_key'),
    ('taxjar', 'custom_auth'),
    ('timescale', 'custom_auth'),
    ('zyte', 'api_key')
)
UPDATE "connect_sessions" cs
SET
  "auth_method_key" = wave4_auth.auth_method_key,
  "oauth_app_mode" = NULL,
  "oauth_app_id" = NULL
FROM wave4_auth
WHERE cs."integration_name" = wave4_auth.integration_name;--> statement-breakpoint

WITH wave4_auth(integration_name, auth_method_key) AS (
  VALUES
    ('aha', 'custom_auth'),
    ('aiven', 'custom_auth'),
    ('avalara', 'custom_auth'),
    ('aws-cloudwatch', 'custom_auth'),
    ('aws-dynamodb', 'custom_auth'),
    ('aws-eventbridge', 'custom_auth'),
    ('aws-lambda', 'custom_auth'),
    ('aws-sns', 'custom_auth'),
    ('canny', 'api_key'),
    ('cartesia', 'api_key'),
    ('census', 'custom_auth'),
    ('confluent-cloud', 'custom_auth'),
    ('crowdin', 'custom_auth'),
    ('dataforseo', 'custom_auth'),
    ('doppler', 'api_key'),
    ('fal-ai', 'api_key'),
    ('fireworks-ai', 'api_key'),
    ('hightouch', 'custom_auth'),
    ('honeycomb', 'custom_auth'),
    ('hume-ai', 'api_key'),
    ('influxdb', 'custom_auth'),
    ('lokalise', 'api_key'),
    ('phrase', 'custom_auth'),
    ('printful', 'api_key'),
    ('printify', 'api_key'),
    ('productboard', 'api_key'),
    ('productlane', 'api_key'),
    ('rudderstack', 'custom_auth'),
    ('scrapingbee', 'api_key'),
    ('semgrep', 'api_key'),
    ('serpapi', 'api_key'),
    ('shortcut', 'api_key'),
    ('taxjar', 'custom_auth'),
    ('timescale', 'custom_auth'),
    ('zyte', 'api_key')
)
UPDATE "connections" c
SET "auth_method_key" = wave4_auth.auth_method_key
FROM wave4_auth
WHERE c."integration_name" = wave4_auth.integration_name;--> statement-breakpoint
