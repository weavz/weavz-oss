CREATE TYPE "public"."computer_audit_actor" AS ENUM('agent', 'user', 'system', 'operator');--> statement-breakpoint
CREATE TYPE "public"."computer_handoff_state" AS ENUM('agent', 'user', 'paused', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."computer_session_status" AS ENUM('pending', 'active', 'paused', 'revoked', 'error');--> statement-breakpoint
CREATE TABLE "computer_session_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"org_id" text NOT NULL,
	"ts" timestamp DEFAULT now() NOT NULL,
	"actor" "computer_audit_actor" NOT NULL,
	"event" text NOT NULL,
	"authority" text,
	"detail" jsonb
);
--> statement-breakpoint
CREATE TABLE "computer_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"workspace_integration_id" uuid,
	"end_user_id" uuid,
	"status" "computer_session_status" DEFAULT 'pending' NOT NULL,
	"handoff_state" "computer_handoff_state" DEFAULT 'agent' NOT NULL,
	"platform" text DEFAULT 'macos' NOT NULL,
	"target_scope" text DEFAULT 'app_window' NOT NULL,
	"allowed_applications" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"auto_pause_on_focus_loss" boolean DEFAULT true NOT NULL,
	"local_runner_token_hash" text,
	"local_runner_token_expires_at" timestamp,
	"user_reclaim_lock" boolean DEFAULT false NOT NULL,
	"permissions" jsonb,
	"capabilities" jsonb,
	"device_info" jsonb,
	"created_by" text,
	"metadata" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_active_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp,
	"released_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "computer_session_audit" ADD CONSTRAINT "computer_session_audit_session_id_computer_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."computer_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_sessions" ADD CONSTRAINT "computer_sessions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_sessions" ADD CONSTRAINT "computer_sessions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_sessions" ADD CONSTRAINT "computer_sessions_workspace_integration_id_workspace_integrations_id_fk" FOREIGN KEY ("workspace_integration_id") REFERENCES "public"."workspace_integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_sessions" ADD CONSTRAINT "computer_sessions_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "computer_session_audit_session_idx" ON "computer_session_audit" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "computer_session_audit_org_idx" ON "computer_session_audit" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "computer_session_audit_ts_idx" ON "computer_session_audit" USING btree ("ts");--> statement-breakpoint
CREATE INDEX "computer_sessions_org_idx" ON "computer_sessions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "computer_sessions_workspace_idx" ON "computer_sessions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "computer_sessions_workspace_integration_idx" ON "computer_sessions" USING btree ("workspace_integration_id");--> statement-breakpoint
CREATE INDEX "computer_sessions_scope_lookup_idx" ON "computer_sessions" USING btree ("org_id","workspace_id","workspace_integration_id","end_user_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "computer_sessions_active_scope_unique_idx" ON "computer_sessions" USING btree ("org_id","workspace_id",coalesce("workspace_integration_id"::text, ''),coalesce("end_user_id"::text, '')) WHERE "computer_sessions"."status" in ('pending', 'active', 'paused');--> statement-breakpoint
CREATE INDEX "computer_sessions_status_idx" ON "computer_sessions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "computer_sessions_local_runner_token_idx" ON "computer_sessions" USING btree ("local_runner_token_hash");
