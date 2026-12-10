CREATE TABLE "computer_device_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"device_code_hash" text NOT NULL,
	"user_code_hash" text NOT NULL,
	"platform" text DEFAULT 'macos' NOT NULL,
	"device_name" text NOT NULL,
	"device_key_hash" text,
	"device_info" jsonb,
	"interval_seconds" integer DEFAULT 5 NOT NULL,
	"last_polled_at" timestamp,
	"poll_count" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"org_id" text,
	"workspace_id" uuid,
	"end_user_id" uuid,
	"auth_user_id" text,
	"approved_at" timestamp,
	"consumed_at" timestamp,
	"expires_at" timestamp NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "computer_device_codes_status_check" CHECK ("computer_device_codes"."status" in ('pending', 'approved', 'denied'))
);
--> statement-breakpoint
CREATE TABLE "computer_devices" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"workspace_id" uuid NOT NULL,
	"end_user_id" uuid NOT NULL,
	"auth_user_id" text NOT NULL,
	"platform" text DEFAULT 'macos' NOT NULL,
	"name" text NOT NULL,
	"device_key_hash" text,
	"access_token_hash" text,
	"access_token_expires_at" timestamp,
	"refresh_token_hash" text,
	"refresh_token_expires_at" timestamp,
	"status" text DEFAULT 'active' NOT NULL,
	"device_info" jsonb,
	"last_seen_at" timestamp,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	"revoked_at" timestamp,
	CONSTRAINT "computer_devices_status_check" CHECK ("computer_devices"."status" in ('active', 'revoked'))
);
--> statement-breakpoint
ALTER TABLE "computer_device_codes" ADD CONSTRAINT "computer_device_codes_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_device_codes" ADD CONSTRAINT "computer_device_codes_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_device_codes" ADD CONSTRAINT "computer_device_codes_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_device_codes" ADD CONSTRAINT "computer_device_codes_auth_user_id_users_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_devices" ADD CONSTRAINT "computer_devices_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_devices" ADD CONSTRAINT "computer_devices_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_devices" ADD CONSTRAINT "computer_devices_end_user_id_end_users_id_fk" FOREIGN KEY ("end_user_id") REFERENCES "public"."end_users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "computer_devices" ADD CONSTRAINT "computer_devices_auth_user_id_users_id_fk" FOREIGN KEY ("auth_user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "computer_device_codes_device_hash_idx" ON "computer_device_codes" USING btree ("device_code_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "computer_device_codes_user_hash_idx" ON "computer_device_codes" USING btree ("user_code_hash");--> statement-breakpoint
CREATE INDEX "computer_device_codes_status_expires_idx" ON "computer_device_codes" USING btree ("status","expires_at");--> statement-breakpoint
CREATE INDEX "computer_device_codes_workspace_idx" ON "computer_device_codes" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "computer_devices_org_idx" ON "computer_devices" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "computer_devices_workspace_user_idx" ON "computer_devices" USING btree ("workspace_id","end_user_id","status");--> statement-breakpoint
CREATE INDEX "computer_devices_auth_user_idx" ON "computer_devices" USING btree ("auth_user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "computer_devices_access_token_hash_idx" ON "computer_devices" USING btree ("access_token_hash");--> statement-breakpoint
CREATE UNIQUE INDEX "computer_devices_refresh_token_hash_idx" ON "computer_devices" USING btree ("refresh_token_hash");--> statement-breakpoint
CREATE INDEX "computer_devices_last_seen_idx" ON "computer_devices" USING btree ("last_seen_at" DESC NULLS LAST);