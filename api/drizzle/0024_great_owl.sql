CREATE TABLE "voucher_codes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"code_hash" text NOT NULL,
	"code_prefix" text NOT NULL,
	"name" text NOT NULL,
	"redemption_mode" text NOT NULL,
	"type" text NOT NULL,
	"plan" text,
	"addon_id" text,
	"quantity" integer DEFAULT 1 NOT NULL,
	"duration_months" integer NOT NULL,
	"valid_from" timestamp DEFAULT now() NOT NULL,
	"valid_until" timestamp,
	"max_redemptions" integer,
	"redemption_count" integer DEFAULT 0 NOT NULL,
	"target_org_id" text,
	"reason" text,
	"metadata" jsonb,
	"created_by" text,
	"revoked_at" timestamp,
	"revoked_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "voucher_codes_redemption_mode_chk" CHECK ("voucher_codes"."redemption_mode" in ('generic', 'one_off')),
	CONSTRAINT "voucher_codes_type_chk" CHECK ("voucher_codes"."type" in ('plan', 'addon')),
	CONSTRAINT "voucher_codes_duration_chk" CHECK ("voucher_codes"."duration_months" between 1 and 36),
	CONSTRAINT "voucher_codes_max_redemptions_chk" CHECK ("voucher_codes"."max_redemptions" is null or "voucher_codes"."max_redemptions" > 0),
	CONSTRAINT "voucher_codes_redemption_count_chk" CHECK ("voucher_codes"."redemption_count" >= 0),
	CONSTRAINT "voucher_codes_mode_shape_chk" CHECK ((
      ("voucher_codes"."redemption_mode" = 'one_off' and "voucher_codes"."max_redemptions" = 1)
      or
      ("voucher_codes"."redemption_mode" = 'generic' and ("voucher_codes"."max_redemptions" is null or "voucher_codes"."max_redemptions" > 1))
    )),
	CONSTRAINT "voucher_codes_shape_chk" CHECK ((
      ("voucher_codes"."type" = 'plan' and "voucher_codes"."plan" in ('pro', 'team', 'scale') and "voucher_codes"."addon_id" is null and "voucher_codes"."quantity" = 1)
      or
      ("voucher_codes"."type" = 'addon' and "voucher_codes"."addon_id" is not null and "voucher_codes"."plan" is null and "voucher_codes"."quantity" between 1 and 10)
    )),
	CONSTRAINT "voucher_codes_window_chk" CHECK ("voucher_codes"."valid_until" is null or "voucher_codes"."valid_until" > "voucher_codes"."valid_from")
);
--> statement-breakpoint
CREATE TABLE "voucher_redemptions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"voucher_id" uuid NOT NULL,
	"org_id" text NOT NULL,
	"redeemed_by" text,
	"grant_id" uuid,
	"metadata" jsonb,
	"redeemed_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "voucher_codes" ADD CONSTRAINT "voucher_codes_target_org_id_organizations_id_fk" FOREIGN KEY ("target_org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_codes" ADD CONSTRAINT "voucher_codes_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_codes" ADD CONSTRAINT "voucher_codes_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD CONSTRAINT "voucher_redemptions_voucher_id_voucher_codes_id_fk" FOREIGN KEY ("voucher_id") REFERENCES "public"."voucher_codes"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD CONSTRAINT "voucher_redemptions_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD CONSTRAINT "voucher_redemptions_redeemed_by_users_id_fk" FOREIGN KEY ("redeemed_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "voucher_redemptions" ADD CONSTRAINT "voucher_redemptions_grant_id_admin_entitlement_grants_id_fk" FOREIGN KEY ("grant_id") REFERENCES "public"."admin_entitlement_grants"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "voucher_codes_code_hash_idx" ON "voucher_codes" USING btree ("code_hash");--> statement-breakpoint
CREATE INDEX "voucher_codes_active_idx" ON "voucher_codes" USING btree ("revoked_at","valid_until");--> statement-breakpoint
CREATE INDEX "voucher_codes_target_org_idx" ON "voucher_codes" USING btree ("target_org_id");--> statement-breakpoint
CREATE UNIQUE INDEX "voucher_redemptions_voucher_org_idx" ON "voucher_redemptions" USING btree ("voucher_id","org_id");--> statement-breakpoint
CREATE INDEX "voucher_redemptions_voucher_idx" ON "voucher_redemptions" USING btree ("voucher_id");--> statement-breakpoint
CREATE INDEX "voucher_redemptions_org_idx" ON "voucher_redemptions" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "voucher_redemptions_grant_idx" ON "voucher_redemptions" USING btree ("grant_id");