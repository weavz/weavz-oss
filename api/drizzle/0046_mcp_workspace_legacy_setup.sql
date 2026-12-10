ALTER TABLE "mcp_servers" ADD COLUMN "legacy_setup_available" boolean DEFAULT false NOT NULL;--> statement-breakpoint
-- Issuing any workspace-bound authorization consumes the legacy initial setup
-- path. These updates share the endpoint row lock with legacy setup claims.
CREATE FUNCTION claim_mcp_workspace_endpoint() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.mcp_server_id IS NOT NULL THEN
    UPDATE mcp_servers SET legacy_setup_available = false
    WHERE id = NEW.mcp_server_id AND legacy_setup_available = true;
  END IF;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
CREATE TRIGGER claim_mcp_workspace_token BEFORE INSERT OR UPDATE OF mcp_server_id ON mcp_oauth_tokens
FOR EACH ROW EXECUTE FUNCTION claim_mcp_workspace_endpoint();
--> statement-breakpoint
CREATE TRIGGER claim_mcp_workspace_code BEFORE INSERT OR UPDATE OF mcp_server_id ON mcp_oauth_authorization_codes
FOR EACH ROW EXECUTE FUNCTION claim_mcp_workspace_endpoint();
--> statement-breakpoint
CREATE TRIGGER claim_mcp_workspace_device BEFORE INSERT OR UPDATE OF mcp_server_id ON mcp_oauth_device_codes
FOR EACH ROW EXECUTE FUNCTION claim_mcp_workspace_endpoint();
--> statement-breakpoint
CREATE TRIGGER claim_mcp_workspace_profile BEFORE INSERT OR UPDATE OF mcp_server_id ON mcp_connector_profiles
FOR EACH ROW EXECUTE FUNCTION claim_mcp_workspace_endpoint();
