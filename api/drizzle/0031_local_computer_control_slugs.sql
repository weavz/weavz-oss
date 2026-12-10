WITH computer_slug_map(old_name, new_name) AS (
  VALUES
    ('agent-local-computer-control', 'local-computer-control'),
    ('agent-local-computer-ai', 'local-computer-control-agent')
)
UPDATE "workspace_integrations" wi
SET "connection_id" = replacement."id"
FROM "connections" old_conn
JOIN computer_slug_map slug_map ON slug_map.old_name = old_conn."integration_name"
JOIN "connections" replacement
  ON replacement."org_id" = old_conn."org_id"
  AND replacement."integration_name" = slug_map.new_name
  AND replacement."external_id" = old_conn."external_id"
  AND COALESCE(replacement."auth_method_key", '') = COALESCE(old_conn."auth_method_key", '')
WHERE wi."connection_id" = old_conn."id"
  AND wi."integration_name" = slug_map.old_name;--> statement-breakpoint
WITH computer_slug_map(old_name, new_name) AS (
  VALUES
    ('agent-local-computer-control', 'local-computer-control'),
    ('agent-local-computer-ai', 'local-computer-control-agent')
)
UPDATE "mcp_server_tools" mst
SET "connection_id" = replacement."id"
FROM "connections" old_conn
JOIN computer_slug_map slug_map ON slug_map.old_name = old_conn."integration_name"
JOIN "connections" replacement
  ON replacement."org_id" = old_conn."org_id"
  AND replacement."integration_name" = slug_map.new_name
  AND replacement."external_id" = old_conn."external_id"
  AND COALESCE(replacement."auth_method_key", '') = COALESCE(old_conn."auth_method_key", '')
WHERE mst."connection_id" = old_conn."id"
  AND mst."integration_name" = slug_map.old_name;--> statement-breakpoint
WITH computer_slug_map(old_name, new_name) AS (
  VALUES
    ('agent-local-computer-control', 'local-computer-control'),
    ('agent-local-computer-ai', 'local-computer-control-agent')
)
UPDATE "connect_sessions" cs
SET "connection_id" = replacement."id"
FROM "connections" old_conn
JOIN computer_slug_map slug_map ON slug_map.old_name = old_conn."integration_name"
JOIN "connections" replacement
  ON replacement."org_id" = old_conn."org_id"
  AND replacement."integration_name" = slug_map.new_name
  AND replacement."external_id" = old_conn."external_id"
  AND COALESCE(replacement."auth_method_key", '') = COALESCE(old_conn."auth_method_key", '')
WHERE cs."connection_id" = old_conn."id"
  AND cs."integration_name" = slug_map.old_name;--> statement-breakpoint
UPDATE "workspace_integrations"
SET "integration_name" = CASE "integration_name"
  WHEN 'agent-local-computer-control' THEN 'local-computer-control'
  WHEN 'agent-local-computer-ai' THEN 'local-computer-control-agent'
  ELSE "integration_name"
END
WHERE "integration_name" IN ('agent-local-computer-control', 'agent-local-computer-ai');--> statement-breakpoint
UPDATE "connect_sessions"
SET "integration_name" = CASE "integration_name"
  WHEN 'agent-local-computer-control' THEN 'local-computer-control'
  WHEN 'agent-local-computer-ai' THEN 'local-computer-control-agent'
  ELSE "integration_name"
END
WHERE "integration_name" IN ('agent-local-computer-control', 'agent-local-computer-ai');--> statement-breakpoint
UPDATE "input_partials"
SET "integration_name" = CASE "integration_name"
  WHEN 'agent-local-computer-control' THEN 'local-computer-control'
  WHEN 'agent-local-computer-ai' THEN 'local-computer-control-agent'
  ELSE "integration_name"
END
WHERE "integration_name" IN ('agent-local-computer-control', 'agent-local-computer-ai');--> statement-breakpoint
UPDATE "end_users"
SET "connect_token_config" = jsonb_set(
  "connect_token_config",
  '{integrationName}',
  to_jsonb(CASE "connect_token_config"->>'integrationName'
    WHEN 'agent-local-computer-control' THEN 'local-computer-control'
    WHEN 'agent-local-computer-ai' THEN 'local-computer-control-agent'
    ELSE "connect_token_config"->>'integrationName'
  END),
  false
)
WHERE "connect_token_config"->>'integrationName' IN ('agent-local-computer-control', 'agent-local-computer-ai');--> statement-breakpoint
UPDATE "mcp_server_tools"
SET "integration_name" = CASE "integration_name"
  WHEN 'agent-local-computer-control' THEN 'local-computer-control'
  WHEN 'agent-local-computer-ai' THEN 'local-computer-control-agent'
  ELSE "integration_name"
END
WHERE "integration_name" IN ('agent-local-computer-control', 'agent-local-computer-ai');--> statement-breakpoint
UPDATE "approval_policies" ap
SET "integration_names" = COALESCE((
  SELECT jsonb_agg(
    CASE elem.value
      WHEN to_jsonb('agent-local-computer-control'::text) THEN to_jsonb('local-computer-control'::text)
      WHEN to_jsonb('agent-local-computer-ai'::text) THEN to_jsonb('local-computer-control-agent'::text)
      ELSE elem.value
    END
  )
  FROM jsonb_array_elements(ap."integration_names") AS elem(value)
), '[]'::jsonb)
WHERE ap."integration_names" ? 'agent-local-computer-control'
  OR ap."integration_names" ? 'agent-local-computer-ai';--> statement-breakpoint
UPDATE "approval_requests"
SET "integration_name" = CASE "integration_name"
  WHEN 'agent-local-computer-control' THEN 'local-computer-control'
  WHEN 'agent-local-computer-ai' THEN 'local-computer-control-agent'
  ELSE "integration_name"
END
WHERE "integration_name" IN ('agent-local-computer-control', 'agent-local-computer-ai');--> statement-breakpoint
UPDATE "approval_receipts"
SET "integration_name" = CASE "integration_name"
  WHEN 'agent-local-computer-control' THEN 'local-computer-control'
  WHEN 'agent-local-computer-ai' THEN 'local-computer-control-agent'
  ELSE "integration_name"
END
WHERE "integration_name" IN ('agent-local-computer-control', 'agent-local-computer-ai');--> statement-breakpoint
UPDATE "connections" c
SET "integration_name" = CASE c."integration_name"
  WHEN 'agent-local-computer-control' THEN 'local-computer-control'
  WHEN 'agent-local-computer-ai' THEN 'local-computer-control-agent'
  ELSE c."integration_name"
END
WHERE c."integration_name" IN ('agent-local-computer-control', 'agent-local-computer-ai')
  AND NOT EXISTS (
    SELECT 1
    FROM "connections" existing
    WHERE existing."org_id" = c."org_id"
      AND existing."integration_name" = CASE c."integration_name"
        WHEN 'agent-local-computer-control' THEN 'local-computer-control'
        WHEN 'agent-local-computer-ai' THEN 'local-computer-control-agent'
        ELSE c."integration_name"
      END
      AND existing."external_id" = c."external_id"
      AND COALESCE(existing."auth_method_key", '') = COALESCE(c."auth_method_key", '')
  );
