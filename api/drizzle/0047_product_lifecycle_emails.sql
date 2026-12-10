CREATE TABLE "email_preferences" (
	"user_id" text PRIMARY KEY NOT NULL,
	"public_id" uuid DEFAULT gen_random_uuid() NOT NULL,
	"workspace_notifications" boolean DEFAULT true NOT NULL,
	"workspace_notice_id" uuid,
	"workspace_notice_at" timestamp,
	"setup_reminders" boolean DEFAULT false NOT NULL,
	"reminders_consented_at" timestamp,
	"last_active_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "email_preferences_public_id_unique" UNIQUE("public_id")
);
--> statement-breakpoint
CREATE TABLE "product_email_outbox" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"user_id" text NOT NULL,
	"workspace_id" uuid,
	"kind" text NOT NULL,
	"event_key" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"scheduled_at" timestamp DEFAULT now() NOT NULL,
	"claim_token" uuid,
	"claimed_at" timestamp,
	"send_started_at" timestamp,
	"accepted_at" timestamp,
	"provider" text,
	"provider_message_id" text,
	"error_code" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "product_email_outbox_event_key_unique" UNIQUE("event_key"),
	CONSTRAINT "product_email_outbox_kind" CHECK ("product_email_outbox"."kind" in ('welcome', 'workspace_ready', 'return_reminder')),
	CONSTRAINT "product_email_outbox_status" CHECK ("product_email_outbox"."status" in ('pending', 'claimed', 'sending', 'accepted', 'failed', 'uncertain', 'skipped'))
);
--> statement-breakpoint
ALTER TABLE "email_preferences" ADD CONSTRAINT "email_preferences_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_email_outbox" ADD CONSTRAINT "product_email_outbox_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "product_email_outbox" ADD CONSTRAINT "product_email_outbox_workspace_id_workspaces_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."workspaces"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "product_email_outbox_due_idx" ON "product_email_outbox" USING btree ("status","scheduled_at");--> statement-breakpoint
CREATE INDEX "product_email_outbox_user_idx" ON "product_email_outbox" USING btree ("user_id","created_at");