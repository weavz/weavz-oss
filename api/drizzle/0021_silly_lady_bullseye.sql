CREATE TYPE "public"."browser_audit_actor" AS ENUM('agent', 'user', 'system', 'operator');--> statement-breakpoint
CREATE TYPE "public"."browser_backend" AS ENUM('container', 'local_chrome');--> statement-breakpoint
CREATE TYPE "public"."browser_handoff_state" AS ENUM('agent', 'user', 'paused', 'revoked');--> statement-breakpoint
CREATE TYPE "public"."browser_session_status" AS ENUM('pending', 'active', 'paused', 'released', 'revoked', 'error');--> statement-breakpoint
CREATE TABLE "browser_session_audit" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"session_id" uuid NOT NULL,
	"org_id" text NOT NULL,
	"ts" timestamp DEFAULT now() NOT NULL,
	"actor" "browser_audit_actor" NOT NULL,
	"event" text NOT NULL,
	"authority" text,
	"detail" jsonb
);
--> statement-breakpoint
CREATE TABLE "browser_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"end_user_id" uuid,
	"status" "browser_session_status" DEFAULT 'pending' NOT NULL,
	"handoff_state" "browser_handoff_state" DEFAULT 'agent' NOT NULL,
	"backend" "browser_backend" DEFAULT 'container' NOT NULL,
	"allowed_hosts" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"profile_key" text,
	"viewer_token_hash" text,
	"cdp_token_hash" text,
	"created_by" text,
	"metadata" jsonb,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"last_active_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp,
	"released_at" timestamp
);
--> statement-breakpoint
ALTER TABLE "browser_session_audit" ADD CONSTRAINT "browser_session_audit_session_id_browser_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."browser_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_sessions" ADD CONSTRAINT "browser_sessions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_sessions" ADD CONSTRAINT "browser_sessions_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "browser_sessions" ADD CONSTRAINT "browser_sessions_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "browser_session_audit_session_idx" ON "browser_session_audit" USING btree ("session_id");--> statement-breakpoint
CREATE INDEX "browser_session_audit_org_idx" ON "browser_session_audit" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "browser_session_audit_ts_idx" ON "browser_session_audit" USING btree ("ts");--> statement-breakpoint
CREATE INDEX "browser_sessions_org_idx" ON "browser_sessions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "browser_sessions_workspace_idx" ON "browser_sessions" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "browser_sessions_status_idx" ON "browser_sessions" USING btree ("status");--> statement-breakpoint
CREATE INDEX "browser_sessions_viewer_token_idx" ON "browser_sessions" USING btree ("viewer_token_hash");--> statement-breakpoint
CREATE INDEX "browser_sessions_cdp_token_idx" ON "browser_sessions" USING btree ("cdp_token_hash");
