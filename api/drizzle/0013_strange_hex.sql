CREATE TYPE "public"."approval_decision" AS ENUM('approved', 'rejected', 'canceled', 'expired');--> statement-breakpoint
CREATE TYPE "public"."approval_policy_decision" AS ENUM('require_approval', 'notify_only', 'block', 'auto_approve');--> statement-breakpoint
CREATE TYPE "public"."approval_request_status" AS ENUM('pending', 'approved', 'rejected', 'expired', 'canceled', 'consumed');--> statement-breakpoint
CREATE TYPE "public"."approval_risk_mode" AS ENUM('always', 'rules', 'model_assisted');--> statement-breakpoint
CREATE TYPE "public"."approval_source" AS ENUM('rest', 'sdk', 'mcp_tools', 'mcp_code', 'playground', 'trigger');--> statement-breakpoint

CREATE TABLE "approval_policies" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid,
	"name" text NOT NULL,
	"description" text,
	"enabled" boolean DEFAULT true NOT NULL,
	"priority" integer DEFAULT 100 NOT NULL,
	"sources" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"mcp_server_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"workspace_integration_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"integration_aliases" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"integration_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"action_names" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"connection_strategies" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"end_user_mode" text DEFAULT 'any' NOT NULL,
	"decision" "approval_policy_decision" DEFAULT 'require_approval' NOT NULL,
	"risk_mode" "approval_risk_mode" DEFAULT 'rules' NOT NULL,
	"rules" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"approvers" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"timeout_seconds" integer DEFAULT 3600 NOT NULL,
	"default_on_timeout" text DEFAULT 'reject' NOT NULL,
	"reuse_window_seconds" integer,
	"metadata" jsonb,
	"created_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "approval_policies_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "approval_policies_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "approval_policies_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "approval_policies_end_user_mode_chk" CHECK ("approval_policies"."end_user_mode" in ('any', 'end_user_present', 'no_end_user')),
	CONSTRAINT "approval_policies_default_timeout_chk" CHECK ("approval_policies"."default_on_timeout" in ('reject', 'expire'))
);--> statement-breakpoint

CREATE TABLE "approval_requests" (
	"id" text PRIMARY KEY NOT NULL,
	"policy_id" uuid,
	"org_id" text NOT NULL,
	"workspace_id" uuid,
	"end_user_id" uuid,
	"source" "approval_source" NOT NULL,
	"status" "approval_request_status" DEFAULT 'pending' NOT NULL,
	"mcp_server_id" uuid,
	"mcp_mode" "mcp_server_mode",
	"mcp_auth_mode" "mcp_server_auth_mode",
	"workspace_integration_id" uuid,
	"integration_name" text NOT NULL,
	"integration_alias" text,
	"action_name" text NOT NULL,
	"connection_strategy" "connection_strategy",
	"connection_scope_summary" text,
	"partial_ids" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"enforced_keys" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"input_hash" text NOT NULL,
	"input_preview" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"redacted_paths" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"risk_score" integer,
	"risk_category" text,
	"risk_reasons" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approver_spec" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"approval_url" text,
	"external_correlation_id" text,
	"idempotency_key" text,
	"requested_by_type" text,
	"requested_by_id" text,
	"decided_at" timestamp,
	"consumed_at" timestamp,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "approval_requests_policy_id_approval_policies_id_fk" FOREIGN KEY ("policy_id") REFERENCES "public"."approval_policies"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "approval_requests_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "approval_requests_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "approval_requests_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "approval_requests_mcp_server_id_mcp_servers_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "approval_requests_workspace_integration_id_workspace_integrations_id_fk" FOREIGN KEY ("workspace_integration_id") REFERENCES "public"."workspace_integrations"("id") ON DELETE set null ON UPDATE no action
);--> statement-breakpoint

CREATE TABLE "approval_decisions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"approval_request_id" text NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid,
	"decision" "approval_decision" NOT NULL,
	"decided_by_type" text NOT NULL,
	"decided_by_id" text,
	"reason" text,
	"metadata" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "approval_decisions_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "approval_decisions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "approval_decisions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action
);--> statement-breakpoint

CREATE TABLE "approval_receipts" (
	"id" text PRIMARY KEY NOT NULL,
	"approval_request_id" text NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid,
	"end_user_id" uuid,
	"source" "approval_source" NOT NULL,
	"mcp_server_id" uuid,
	"integration_name" text NOT NULL,
	"integration_alias" text,
	"action_name" text NOT NULL,
	"input_hash" text NOT NULL,
	"idempotency_key" text,
	"actor_type" text,
	"actor_id" text,
	"expires_at" timestamp NOT NULL,
	"consumed_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "approval_receipts_approval_request_id_approval_requests_id_fk" FOREIGN KEY ("approval_request_id") REFERENCES "public"."approval_requests"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "approval_receipts_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "approval_receipts_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action,
	CONSTRAINT "approval_receipts_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE set null ON UPDATE no action,
	CONSTRAINT "approval_receipts_mcp_server_id_mcp_servers_id_fk" FOREIGN KEY ("mcp_server_id") REFERENCES "public"."mcp_servers"("id") ON DELETE set null ON UPDATE no action
);--> statement-breakpoint

CREATE INDEX "approval_policies_org_workspace_idx" ON "approval_policies" USING btree ("org_id","workspace_id");--> statement-breakpoint
CREATE INDEX "approval_policies_org_enabled_idx" ON "approval_policies" USING btree ("org_id","enabled");--> statement-breakpoint
CREATE INDEX "approval_policies_priority_idx" ON "approval_policies" USING btree ("org_id","priority");--> statement-breakpoint
CREATE INDEX "approval_requests_org_status_created_idx" ON "approval_requests" USING btree ("org_id","status","created_at");--> statement-breakpoint
CREATE INDEX "approval_requests_workspace_status_idx" ON "approval_requests" USING btree ("workspace_id","status");--> statement-breakpoint
CREATE INDEX "approval_requests_end_user_status_idx" ON "approval_requests" USING btree ("end_user_id","status");--> statement-breakpoint
CREATE INDEX "approval_requests_input_hash_idx" ON "approval_requests" USING btree ("org_id","input_hash");--> statement-breakpoint
CREATE INDEX "approval_requests_mcp_server_idx" ON "approval_requests" USING btree ("mcp_server_id");--> statement-breakpoint
CREATE INDEX "approval_requests_expires_idx" ON "approval_requests" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "approval_decisions_request_idx" ON "approval_decisions" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "approval_decisions_org_created_idx" ON "approval_decisions" USING btree ("org_id","created_at");--> statement-breakpoint
CREATE INDEX "approval_receipts_request_idx" ON "approval_receipts" USING btree ("approval_request_id");--> statement-breakpoint
CREATE INDEX "approval_receipts_lookup_idx" ON "approval_receipts" USING btree ("org_id","workspace_id","source","integration_name","action_name","input_hash");--> statement-breakpoint
CREATE INDEX "approval_receipts_expires_idx" ON "approval_receipts" USING btree ("expires_at");
