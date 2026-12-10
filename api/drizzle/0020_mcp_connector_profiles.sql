CREATE TABLE "mcp_connector_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"provider" text NOT NULL,
	"auth_user_id" text NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"end_user_id" uuid NOT NULL,
	"mcp_server_id" uuid NOT NULL,
	"resource" text NOT NULL,
	"metadata" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "mcp_connector_profiles" ADD CONSTRAINT "mcp_connector_profiles_auth_user_id_users_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_connector_profiles" ADD CONSTRAINT "mcp_connector_profiles_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_connector_profiles" ADD CONSTRAINT "mcp_connector_profiles_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_connector_profiles" ADD CONSTRAINT "mcp_connector_profiles_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_connector_profiles" ADD CONSTRAINT "mcp_connector_profiles_mcp_server_id_mcp_servers_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_connector_profiles_provider_user_resource_workspace_idx" ON "mcp_connector_profiles" USING btree ("provider","auth_user_id","resource","workspace_id");--> statement-breakpoint
CREATE INDEX "mcp_connector_profiles_auth_user_idx" ON "mcp_connector_profiles" USING btree ("auth_user_id");--> statement-breakpoint
CREATE INDEX "mcp_connector_profiles_server_idx" ON "mcp_connector_profiles" USING btree ("mcp_server_id");--> statement-breakpoint
CREATE INDEX "mcp_connector_profiles_workspace_idx" ON "mcp_connector_profiles" USING btree ("workspace_id");
