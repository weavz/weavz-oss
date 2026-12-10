CREATE TEMP TABLE develop_sync_auth (integration_name text PRIMARY KEY, auth_method_key text NOT NULL) ON COMMIT DROP;--> statement-breakpoint

INSERT INTO develop_sync_auth (integration_name, auth_method_key) VALUES
    ('agorapulse', 'api_key'),
    ('api-video', 'custom_auth'),
    ('beatoven-ai', 'api_key'),
    ('black-forest-labs', 'api_key'),
    ('brandmentions', 'api_key'),
    ('bria-ai', 'api_key'),
    ('brightcove', 'oauth2'),
    ('buffer', 'api_key'),
    ('bunny-stream', 'custom_auth'),
    ('clipdrop', 'api_key'),
    ('contentstudio', 'api_key'),
    ('convertapi', 'api_key'),
    ('creatomate', 'api_key'),
    ('d-id', 'custom_auth'),
    ('dacast', 'api_key'),
    ('filestack', 'custom_auth'),
    ('freeconvert', 'api_key'),
    ('getimg-ai', 'api_key'),
    ('higgsfield', 'custom_auth'),
    ('hootsuite', 'oauth2'),
    ('imagekit', 'custom_auth'),
    ('jasper', 'api_key'),
    ('json2video', 'api_key'),
    ('jwplayer', 'custom_auth'),
    ('kaltura', 'custom_auth'),
    ('kling-ai', 'api_key'),
    ('lalal-ai', 'api_key'),
    ('luma-dream-machine', 'api_key'),
    ('magnific', 'api_key'),
    ('meltwater', 'api_key'),
    ('mention', 'api_key'),
    ('metricool', 'custom_auth'),
    ('minimax', 'api_key'),
    ('murf', 'custom_auth'),
    ('musicfy', 'api_key'),
    ('octolens', 'api_key'),
    ('photoroom', 'api_key'),
    ('placid', 'api_key'),
    ('planable', 'api_key'),
    ('publer', 'custom_auth'),
    ('recraft', 'api_key'),
    ('runware', 'api_key'),
    ('segmind', 'api_key'),
    ('shotstack', 'custom_auth'),
    ('socialinsider', 'api_key'),
    ('stability-ai', 'api_key'),
    ('tavus', 'api_key'),
    ('the-brief', 'custom_auth'),
    ('tiktok', 'custom_auth'),
    ('transloadit', 'custom_auth'),
    ('typefully', 'api_key'),
    ('uploadcare', 'custom_auth'),
    ('vdocipher', 'api_key'),
    ('vidu-ai', 'api_key'),
    ('vista-social', 'api_key'),
    ('zamzar', 'api_key'),
    ('zernio', 'api_key');--> statement-breakpoint

UPDATE "workspace_integrations" wi SET "auth_method_key" = a.auth_method_key,
  "oauth_app_mode" = CASE WHEN a.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END
FROM develop_sync_auth a WHERE wi."integration_name" = a.integration_name AND wi."auth_method_key" IS NULL;--> statement-breakpoint

UPDATE "connect_sessions" cs SET "auth_method_key" = a.auth_method_key,
  "oauth_app_mode" = CASE WHEN a.auth_method_key = 'oauth2' THEN 'weavz_managed' ELSE NULL END
FROM develop_sync_auth a WHERE cs."integration_name" = a.integration_name AND cs."auth_method_key" IS NULL;--> statement-breakpoint

UPDATE "connections" c SET "auth_method_key" = a.auth_method_key FROM develop_sync_auth a WHERE c."integration_name" = a.integration_name AND c."auth_method_key" IS NULL;--> statement-breakpoint

DROP TABLE develop_sync_auth;--> statement-breakpoint
