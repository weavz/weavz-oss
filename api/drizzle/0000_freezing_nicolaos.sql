CREATE TYPE "public"."connection_scope" AS ENUM('ORGANIZATION', 'WORKSPACE', 'USER');--> statement-breakpoint
CREATE TYPE "public"."connection_status" AS ENUM('ACTIVE', 'ERROR', 'EXPIRED');--> statement-breakpoint
CREATE TYPE "public"."connection_strategy" AS ENUM('fixed', 'per_user', 'per_user_with_fallback');--> statement-breakpoint
CREATE TYPE "public"."connection_type" AS ENUM('OAUTH2', 'CLOUD_OAUTH2', 'PLATFORM_OAUTH2', 'SECRET_TEXT', 'BASIC_AUTH', 'CUSTOM_AUTH');--> statement-breakpoint
CREATE TYPE "public"."mcp_server_mode" AS ENUM('TOOLS', 'CODE');--> statement-breakpoint
CREATE TYPE "public"."tool_type" AS ENUM('ACTION', 'TRIGGER');--> statement-breakpoint
CREATE TYPE "public"."trigger_type" AS ENUM('WEBHOOK', 'POLLING', 'APP_WEBHOOK', 'SCHEDULE');--> statement-breakpoint
CREATE TYPE "public"."workspace_member_role" AS ENUM('admin', 'member');--> statement-breakpoint
CREATE TABLE "accounts" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"account_id" text NOT NULL,
	"provider_id" text NOT NULL,
	"access_token" text,
	"refresh_token" text,
	"access_token_expires_at" timestamp,
	"refresh_token_expires_at" timestamp,
	"scope" text,
	"id_token" text,
	"password" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "activity_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"type" text NOT NULL,
	"integration_name" text,
	"action_name" text,
	"trigger_name" text,
	"resource_id" text,
	"status" text NOT NULL,
	"duration" integer,
	"user_id" text,
	"metadata" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "addon_subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"addon_id" text NOT NULL,
	"category" text NOT NULL,
	"quantity" integer NOT NULL,
	"stripe_subscription_item_id" text NOT NULL,
	"canceled_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "addon_subscriptions_stripe_subscription_item_id_unique" UNIQUE("stripe_subscription_item_id")
);
--> statement-breakpoint
CREATE TABLE "api_keys" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"key_hash" text NOT NULL,
	"key_prefix" text NOT NULL,
	"permissions" jsonb,
	"last_used_at" timestamp,
	"expires_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_event_routes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"trigger_source_id" uuid NOT NULL,
	"app_name" text NOT NULL,
	"event" text NOT NULL,
	"identifier_value" text NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "app_webhook_secrets" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"integration_name" text NOT NULL,
	"secret" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "connect_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid,
	"token_hash" text NOT NULL,
	"integration_name" text NOT NULL,
	"connection_name" text NOT NULL,
	"external_id" text NOT NULL,
	"end_user_id" uuid,
	"scope" text DEFAULT 'ORGANIZATION' NOT NULL,
	"oauth_state" text,
	"code_verifier" text,
	"success_redirect_uri" text,
	"error_redirect_uri" text,
	"status" text DEFAULT 'PENDING' NOT NULL,
	"connection_id" uuid,
	"error" text,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "connect_sessions_token_hash_unique" UNIQUE("token_hash")
);
--> statement-breakpoint
CREATE TABLE "connections" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid,
	"end_user_id" uuid,
	"scope" "connection_scope" DEFAULT 'ORGANIZATION' NOT NULL,
	"external_id" text NOT NULL,
	"display_name" text NOT NULL,
	"integration_name" text NOT NULL,
	"integration_version" text,
	"type" "connection_type" NOT NULL,
	"status" "connection_status" DEFAULT 'ACTIVE' NOT NULL,
	"value" jsonb NOT NULL,
	"metadata" jsonb,
	"suspended" boolean DEFAULT false NOT NULL,
	"suspended_at" timestamp,
	"suspend_reason" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "end_users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"external_id" text,
	"auth_user_id" text,
	"display_name" text,
	"email" text,
	"metadata" jsonb,
	"connect_token_hash" text,
	"connect_token_config" jsonb,
	"connect_token_expires_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "input_partials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"integration_name" text NOT NULL,
	"action_name" text,
	"name" text NOT NULL,
	"description" text,
	"values" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"enforced_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"is_default" boolean DEFAULT false NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "invitations" (
	"id" text PRIMARY KEY NOT NULL,
	"email" text NOT NULL,
	"inviter_id" text NOT NULL,
	"organization_id" text NOT NULL,
	"role" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "kv_entries" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"context_id" text NOT NULL,
	"key" text NOT NULL,
	"value" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_server_tools" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"mcp_server_id" uuid NOT NULL,
	"integration_name" text NOT NULL,
	"integration_alias" text NOT NULL,
	"action_name" text NOT NULL,
	"tool_type" "tool_type" DEFAULT 'ACTION' NOT NULL,
	"connection_id" uuid,
	"source_workspace_integration_id" uuid,
	"display_name" text,
	"description" text,
	"input_defaults" jsonb,
	"partial_ids" jsonb,
	"sort_order" integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE TABLE "mcp_servers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid,
	"name" text NOT NULL,
	"description" text,
	"bearer_token_hash" text NOT NULL,
	"mode" "mcp_server_mode" DEFAULT 'TOOLS' NOT NULL,
	"created_by" text NOT NULL,
	"end_user_id" uuid,
	"suspended" boolean DEFAULT false NOT NULL,
	"suspended_at" timestamp,
	"suspend_reason" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "members" (
	"id" text PRIMARY KEY NOT NULL,
	"organization_id" text NOT NULL,
	"user_id" text NOT NULL,
	"role" text DEFAULT 'member' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "oauth_apps" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text,
	"integration_name" text NOT NULL,
	"client_id" text NOT NULL,
	"client_secret" jsonb NOT NULL,
	"auth_url" text,
	"token_url" text,
	"scope" text,
	"extra_params" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "organizations" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"slug" text,
	"logo" text,
	"metadata" text,
	"stripe_customer_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp,
	CONSTRAINT "organizations_slug_unique" UNIQUE("slug")
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" text PRIMARY KEY NOT NULL,
	"user_id" text NOT NULL,
	"token" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"ip_address" text,
	"user_agent" text,
	"active_organization_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "sessions_token_unique" UNIQUE("token")
);
--> statement-breakpoint
CREATE TABLE "store_entries" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"context_id" text NOT NULL,
	"key" text NOT NULL,
	"value" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "subscriptions" (
	"id" text PRIMARY KEY NOT NULL,
	"plan" text NOT NULL,
	"reference_id" text NOT NULL,
	"stripe_customer_id" text,
	"stripe_subscription_id" text,
	"status" text NOT NULL,
	"period_start" timestamp,
	"period_end" timestamp,
	"cancel_at_period_end" boolean,
	"cancel_at" timestamp,
	"canceled_at" timestamp,
	"ended_at" timestamp,
	"seats" integer,
	"trial_start" timestamp,
	"trial_end" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trigger_events" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"trigger_source_id" uuid,
	"source_name" text NOT NULL,
	"payload" jsonb NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "trigger_sources" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"trigger_type" "trigger_type" NOT NULL,
	"integration_name" text NOT NULL,
	"trigger_name" text NOT NULL,
	"webhook_path" text,
	"schedule" jsonb,
	"scheduler_job_id" text,
	"renewal_cron" text,
	"renewal_job_id" text,
	"polling_interval_minutes" integer,
	"last_polled_at" timestamp,
	"simulate" boolean DEFAULT false NOT NULL,
	"callback_url" text,
	"callback_headers" jsonb,
	"callback_metadata" jsonb,
	"connection_resolve" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "usage_records" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"period_start" timestamp NOT NULL,
	"period_end" timestamp NOT NULL,
	"action_executions" integer DEFAULT 0 NOT NULL,
	"code_executions" integer DEFAULT 0 NOT NULL,
	"sandbox_seconds" integer DEFAULT 0 NOT NULL,
	"extra_actions_quota" integer DEFAULT 0 NOT NULL,
	"extra_sandbox_seconds" integer DEFAULT 0 NOT NULL,
	"extra_storage_bytes" integer DEFAULT 0 NOT NULL,
	"extra_kv_entries" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" text PRIMARY KEY NOT NULL,
	"name" text NOT NULL,
	"email" text NOT NULL,
	"email_verified" boolean DEFAULT false NOT NULL,
	"image" text,
	"stripe_customer_id" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
CREATE TABLE "verifications" (
	"id" text PRIMARY KEY NOT NULL,
	"identifier" text NOT NULL,
	"value" text NOT NULL,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" text PRIMARY KEY NOT NULL,
	"org_id" text NOT NULL,
	"trigger_source_id" text NOT NULL,
	"callback_url" text NOT NULL,
	"event_type" text NOT NULL,
	"payload" jsonb NOT NULL,
	"attempt" integer DEFAULT 1 NOT NULL,
	"status" text NOT NULL,
	"http_status" integer,
	"error_message" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"delivered_at" timestamp
);
--> statement-breakpoint
CREATE TABLE "webhook_events" (
	"id" text PRIMARY KEY NOT NULL,
	"stripe_event_id" text NOT NULL,
	"event_type" text NOT NULL,
	"processed_at" timestamp DEFAULT now() NOT NULL,
	"org_id" text,
	CONSTRAINT "webhook_events_stripe_event_id_unique" UNIQUE("stripe_event_id")
);
--> statement-breakpoint
CREATE TABLE "workspace_integrations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"integration_name" text NOT NULL,
	"alias" text NOT NULL,
	"connection_strategy" "connection_strategy" DEFAULT 'fixed' NOT NULL,
	"connection_id" uuid,
	"display_name" text,
	"enabled_actions" jsonb,
	"sort_order" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspace_members" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" uuid NOT NULL,
	"member_id" text NOT NULL,
	"role" "workspace_member_role" DEFAULT 'member' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "workspaces" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"suspended" boolean DEFAULT false NOT NULL,
	"suspended_at" timestamp,
	"suspend_reason" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "accounts" ADD CONSTRAINT "accounts_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "addon_subscriptions" ADD CONSTRAINT "addon_subscriptions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "api_keys" ADD CONSTRAINT "api_keys_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "app_event_routes" ADD CONSTRAINT "app_event_routes_trigger_source_id_trigger_sources_id_fk" FOREIGN KEY ("trigger_source_id") REFERENCES "public"."trigger_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connect_sessions" ADD CONSTRAINT "connect_sessions_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "connections" ADD CONSTRAINT "connections_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "end_users" ADD CONSTRAINT "end_users_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "end_users" ADD CONSTRAINT "end_users_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "end_users" ADD CONSTRAINT "end_users_auth_user_id_users_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "input_partials" ADD CONSTRAINT "input_partials_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_inviter_id_users_id_fk" FOREIGN KEY ("inviter_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invitations" ADD CONSTRAINT "invitations_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "kv_entries" ADD CONSTRAINT "kv_entries_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_server_tools" ADD CONSTRAINT "mcp_server_tools_mcp_server_id_mcp_servers_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_server_tools" ADD CONSTRAINT "mcp_server_tools_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_server_tools" ADD CONSTRAINT "mcp_server_tools_source_workspace_integration_id_workspace_integrations_id_fk" FOREIGN KEY ("source_workspace_integration_id") REFERENCES "public"."workspace_integrations"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD CONSTRAINT "mcp_servers_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD CONSTRAINT "mcp_servers_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "mcp_servers" ADD CONSTRAINT "mcp_servers_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_organization_id_organizations_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "members" ADD CONSTRAINT "members_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "trigger_events" ADD CONSTRAINT "trigger_events_trigger_source_id_trigger_sources_id_fk" FOREIGN KEY ("trigger_source_id") REFERENCES "public"."trigger_sources"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "usage_records" ADD CONSTRAINT "usage_records_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_integrations" ADD CONSTRAINT "workspace_integrations_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_integrations" ADD CONSTRAINT "workspace_integrations_connection_id_connections_id_fk" FOREIGN KEY ("connection_id") REFERENCES "public"."connections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_members" ADD CONSTRAINT "workspace_members_member_id_members_id_fk" FOREIGN KEY ("member_id") REFERENCES "public"."members"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspaces" ADD CONSTRAINT "workspaces_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "activity_log_org_created_idx" ON "activity_log" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "activity_log_org_type_idx" ON "activity_log" USING btree ("org_id","type");--> statement-breakpoint
CREATE INDEX "activity_log_org_integration_idx" ON "activity_log" USING btree ("org_id","integration_name");--> statement-breakpoint
CREATE INDEX "addon_subscriptions_org_idx" ON "addon_subscriptions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "addon_subscriptions_stripe_item_idx" ON "addon_subscriptions" USING btree ("stripe_subscription_item_id");--> statement-breakpoint
CREATE INDEX "api_keys_org_idx" ON "api_keys" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "api_keys_key_hash_idx" ON "api_keys" USING btree ("key_hash");--> statement-breakpoint
CREATE INDEX "app_event_routes_lookup_idx" ON "app_event_routes" USING btree ("app_name","event","identifier_value");--> statement-breakpoint
CREATE INDEX "app_event_routes_org_idx" ON "app_event_routes" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "app_event_routes_trigger_source_idx" ON "app_event_routes" USING btree ("trigger_source_id");--> statement-breakpoint
CREATE UNIQUE INDEX "app_webhook_secrets_org_integration_idx" ON "app_webhook_secrets" USING btree ("org_id","integration_name");--> statement-breakpoint
CREATE INDEX "connect_sessions_org_idx" ON "connect_sessions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "connect_sessions_oauth_state_idx" ON "connect_sessions" USING btree ("oauth_state");--> statement-breakpoint
CREATE INDEX "connect_sessions_expires_at_idx" ON "connect_sessions" USING btree ("expires_at");--> statement-breakpoint
CREATE INDEX "connections_org_id_idx" ON "connections" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "connections_org_integration_external_idx" ON "connections" USING btree ("org_id","integration_name","external_id");--> statement-breakpoint
CREATE INDEX "connections_integration_name_idx" ON "connections" USING btree ("integration_name");--> statement-breakpoint
CREATE INDEX "connections_status_idx" ON "connections" USING btree ("status");--> statement-breakpoint
CREATE INDEX "connections_suspended_idx" ON "connections" USING btree ("suspended","org_id");--> statement-breakpoint
CREATE INDEX "connections_org_created_idx" ON "connections" USING btree ("org_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "end_users_org_workspace_external_idx" ON "end_users" USING btree ("org_id","workspace_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "end_users_org_workspace_auth_user_idx" ON "end_users" USING btree ("org_id","workspace_id","auth_user_id");--> statement-breakpoint
CREATE INDEX "end_users_org_idx" ON "end_users" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "end_users_workspace_idx" ON "end_users" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "input_partials_workspace_name_idx" ON "input_partials" USING btree ("workspace_id","name");--> statement-breakpoint
CREATE INDEX "input_partials_workspace_idx" ON "input_partials" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "input_partials_workspace_integration_action_idx" ON "input_partials" USING btree ("workspace_id","integration_name","action_name");--> statement-breakpoint
CREATE UNIQUE INDEX "kv_entries_org_ctx_key" ON "kv_entries" USING btree ("org_id","context_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "mcp_server_tools_server_alias_action_idx" ON "mcp_server_tools" USING btree ("mcp_server_id","integration_alias","action_name");--> statement-breakpoint
CREATE INDEX "mcp_server_tools_server_idx" ON "mcp_server_tools" USING btree ("mcp_server_id");--> statement-breakpoint
CREATE INDEX "mcp_server_tools_source_wi_idx" ON "mcp_server_tools" USING btree ("source_workspace_integration_id");--> statement-breakpoint
CREATE INDEX "mcp_servers_org_idx" ON "mcp_servers" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "mcp_servers_suspended_idx" ON "mcp_servers" USING btree ("suspended","org_id");--> statement-breakpoint
CREATE INDEX "mcp_servers_org_created_idx" ON "mcp_servers" USING btree ("org_id","created_at" DESC NULLS LAST);--> statement-breakpoint
CREATE UNIQUE INDEX "members_org_user_idx" ON "members" USING btree ("organization_id","user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "oauth_apps_org_integration_idx" ON "oauth_apps" USING btree ("org_id","integration_name");--> statement-breakpoint
CREATE INDEX "oauth_apps_integration_name_idx" ON "oauth_apps" USING btree ("integration_name");--> statement-breakpoint
CREATE UNIQUE INDEX "store_entries_org_context_key_idx" ON "store_entries" USING btree ("org_id","context_id","key");--> statement-breakpoint
CREATE INDEX "trigger_events_trigger_source_idx" ON "trigger_events" USING btree ("trigger_source_id");--> statement-breakpoint
CREATE INDEX "trigger_events_created_at_idx" ON "trigger_events" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "trigger_sources_org_id_idx" ON "trigger_sources" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "trigger_sources_webhook_path_idx" ON "trigger_sources" USING btree ("webhook_path");--> statement-breakpoint
CREATE UNIQUE INDEX "usage_records_org_period_idx" ON "usage_records" USING btree ("org_id","period_start");--> statement-breakpoint
CREATE INDEX "usage_records_org_idx" ON "usage_records" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_org_idx" ON "webhook_deliveries" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_status_idx" ON "webhook_deliveries" USING btree ("status","created_at");--> statement-breakpoint
CREATE INDEX "webhook_events_stripe_id_idx" ON "webhook_events" USING btree ("stripe_event_id");--> statement-breakpoint
CREATE INDEX "webhook_events_org_idx" ON "webhook_events" USING btree ("org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_integrations_workspace_alias_idx" ON "workspace_integrations" USING btree ("workspace_id","alias");--> statement-breakpoint
CREATE INDEX "workspace_integrations_workspace_idx" ON "workspace_integrations" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "workspace_integrations_connection_idx" ON "workspace_integrations" USING btree ("connection_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_members_workspace_member_idx" ON "workspace_members" USING btree ("workspace_id","member_id");--> statement-breakpoint
CREATE UNIQUE INDEX "workspaces_org_slug_idx" ON "workspaces" USING btree ("org_id","slug");--> statement-breakpoint
CREATE INDEX "workspaces_suspended_idx" ON "workspaces" USING btree ("suspended","org_id");--> statement-breakpoint
CREATE INDEX "workspaces_org_created_idx" ON "workspaces" USING btree ("org_id","created_at" DESC NULLS LAST);