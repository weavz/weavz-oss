CREATE TABLE "sandbox_instances" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" text NOT NULL,
  "workspace_id" uuid,
  "end_user_id" uuid,
  "sandbox_id" text NOT NULL,
  "runtime" text DEFAULT 'advanced-code' NOT NULL,
  "persistent" boolean DEFAULT false NOT NULL,
  "storage_prefix" text,
  "status" text DEFAULT 'active' NOT NULL,
  "cleanup_attempts" integer DEFAULT 0 NOT NULL,
  "destroy_error" text,
  "last_used_at" timestamp DEFAULT now() NOT NULL,
  "expires_at" timestamp NOT NULL,
  "destroyed_at" timestamp,
  "metadata" jsonb,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX "sandbox_instances_sandbox_id_idx" ON "sandbox_instances" USING btree ("sandbox_id");
--> statement-breakpoint
CREATE INDEX "sandbox_instances_org_status_idx" ON "sandbox_instances" USING btree ("org_id","status");
--> statement-breakpoint
CREATE INDEX "sandbox_instances_workspace_idx" ON "sandbox_instances" USING btree ("org_id","workspace_id");
--> statement-breakpoint
CREATE INDEX "sandbox_instances_expires_idx" ON "sandbox_instances" USING btree ("status","expires_at");
