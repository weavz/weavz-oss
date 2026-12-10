CREATE TYPE "public"."mcp_server_auth_mode" AS ENUM('oauth', 'bearer', 'oauth_and_bearer');--> statement-breakpoint
CREATE TYPE "public"."mcp_server_end_user_access" AS ENUM('restricted', 'open');--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD COLUMN "auth_mode" "mcp_server_auth_mode";--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD COLUMN "end_user_access" "mcp_server_end_user_access";--> statement-breakpoint
UPDATE "mcp_servers" SET "auth_mode" = 'oauth_and_bearer';--> statement-breakpoint
UPDATE "mcp_servers" SET "end_user_access" = 'restricted';--> statement-breakpoint
ALTER TABLE "mcp_servers" ALTER COLUMN "auth_mode" SET DEFAULT 'oauth';--> statement-breakpoint
ALTER TABLE "mcp_servers" ALTER COLUMN "auth_mode" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_servers" ALTER COLUMN "end_user_access" SET DEFAULT 'restricted';--> statement-breakpoint
ALTER TABLE "mcp_servers" ALTER COLUMN "end_user_access" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "mcp_servers" ALTER COLUMN "bearer_token_hash" DROP NOT NULL;--> statement-breakpoint
CREATE TABLE "mcp_oauth_tokens" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"mcp_server_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"end_user_id" uuid NOT NULL,
	"token_hash" text NOT NULL,
	"token_prefix" text NOT NULL,
	"scopes" jsonb,
	"issued_by" text,
	"last_used_at" timestamp,
	"expires_at" timestamp NOT NULL,
	"revoked_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "mcp_oauth_tokens" ADD CONSTRAINT "mcp_oauth_tokens_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_tokens" ADD CONSTRAINT "mcp_oauth_tokens_mcp_server_id_mcp_servers_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_tokens" ADD CONSTRAINT "mcp_oauth_tokens_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_tokens" ADD CONSTRAINT "mcp_oauth_tokens_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_tokens_hash_idx" ON "mcp_oauth_tokens" USING btree ("token_hash");--> statement-breakpoint
CREATE INDEX "mcp_oauth_tokens_server_idx" ON "mcp_oauth_tokens" USING btree ("mcp_server_id");--> statement-breakpoint
CREATE INDEX "mcp_oauth_tokens_end_user_idx" ON "mcp_oauth_tokens" USING btree ("end_user_id");--> statement-breakpoint
CREATE INDEX "mcp_oauth_tokens_expires_idx" ON "mcp_oauth_tokens" USING btree ("expires_at");--> statement-breakpoint
CREATE TABLE "mcp_oauth_authorization_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"mcp_server_id" uuid NOT NULL,
	"workspace_id" uuid NOT NULL,
	"end_user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"client_id" text NOT NULL,
	"redirect_uri" text NOT NULL,
	"resource" text NOT NULL,
	"code_challenge" text NOT NULL,
	"code_challenge_method" text DEFAULT 'S256' NOT NULL,
	"scopes" jsonb,
	"expires_at" timestamp NOT NULL,
	"used_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);--> statement-breakpoint
ALTER TABLE "mcp_oauth_authorization_codes" ADD CONSTRAINT "mcp_oauth_authorization_codes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_authorization_codes" ADD CONSTRAINT "mcp_oauth_authorization_codes_mcp_server_id_mcp_servers_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_authorization_codes" ADD CONSTRAINT "mcp_oauth_authorization_codes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_oauth_authorization_codes" ADD CONSTRAINT "mcp_oauth_authorization_codes_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_oauth_codes_hash_idx" ON "mcp_oauth_authorization_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "mcp_oauth_codes_server_idx" ON "mcp_oauth_authorization_codes" USING btree ("mcp_server_id");--> statement-breakpoint
CREATE INDEX "mcp_oauth_codes_expires_idx" ON "mcp_oauth_authorization_codes" USING btree ("expires_at");
