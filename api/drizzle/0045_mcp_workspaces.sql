ALTER TABLE "mcp_servers" ADD COLUMN "is_canonical" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD COLUMN "allow_workspace_members" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Adopt endpoints without changing their URLs, grants, principals or settings.
-- Additional legacy endpoints remain valid compatibility connections.
WITH ranked AS (
  SELECT s.id, row_number() OVER (
    PARTITION BY s.workspace_id
    ORDER BY (s.settings @> '{"connector":{"enabled":true}}'::jsonb AND s.mode = 'CODE') DESC NULLS LAST,
             s.created_at, s.id
  ) AS rank
  FROM mcp_servers s JOIN workspaces w ON w.id = s.workspace_id AND w.org_id = s.org_id
)
UPDATE mcp_servers s SET is_canonical = true FROM ranked r WHERE s.id = r.id AND r.rank = 1;
--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_servers_canonical_workspace_idx" ON "mcp_servers" USING btree ("workspace_id") WHERE "mcp_servers"."is_canonical" = true;
--> statement-breakpoint
-- Parent workspace deletion is explicit and may cascade; deleting a bound
-- identity or an endpoint alone must not leave a workspace without its endpoint.
CREATE FUNCTION protect_mcp_workspace_endpoint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.is_canonical
    AND EXISTS (SELECT 1 FROM organizations WHERE id = OLD.org_id)
    AND EXISTS (SELECT 1 FROM workspaces WHERE id = OLD.workspace_id) THEN
    RAISE EXCEPTION 'MCP Workspace endpoint must be removed by deleting its workspace'
      USING ERRCODE = '23514';
  END IF;
  RETURN OLD;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER protect_mcp_workspace_endpoint BEFORE DELETE ON mcp_servers
FOR EACH ROW EXECUTE FUNCTION protect_mcp_workspace_endpoint();
