CREATE TABLE "mcp_oauth_device_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_code_hash" text NOT NULL,
	"user_code_hash" text NOT NULL,
	"client_id" text NOT NULL,
	"resource" text NOT NULL,
	"scopes" jsonb,
	"provider" text DEFAULT 'custom' NOT NULL,
	"interval_seconds" integer DEFAULT 5 NOT NULL,
	"last_polled_at" timestamp,
	"poll_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"org_id" text,
	"mcp_server_id" uuid,
	"workspace_id" uuid,
	"end_user_id" uuid,
	"auth_user_id" text,
	"approved_at" timestamp,
	"consumed_at" timestamp,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "mcp_oauth_device_codes_status_check" CHECK ("mcp_oauth_device_codes"."status" in ('pending', 'approved', 'denied'))
);
--> statement-breakpoint
ALTER TABLE "mcp_oauth_device_codes" ADD CONSTRAINT "mcp_oauth_device_codes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_device_codes" ADD CONSTRAINT "mcp_oauth_device_codes_mcp_server_id_mcp_servers_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_device_codes" ADD CONSTRAINT "mcp_oauth_device_codes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_device_codes" ADD CONSTRAINT "mcp_oauth_device_codes_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_device_codes" ADD CONSTRAINT "mcp_oauth_device_codes_auth_user_id_users_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_device_codes_device_hash_idx" ON "mcp_oauth_device_codes" USING btree ("device_code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_device_codes_user_hash_idx" ON "mcp_oauth_device_codes" USING btree ("user_code_hash");--> statement-breakpoint
CREATE INDEX "mcp_oauth_device_codes_status_expires_idx" ON "mcp_oauth_device_codes" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "mcp_oauth_device_codes_server_idx" ON "mcp_oauth_device_codes" USING btree ("mcp_server_id");--> statement-breakpoint
CREATE INDEX "mcp_oauth_device_codes_workspace_idx" ON "mcp_oauth_device_codes" USING btree ("workspace_id");