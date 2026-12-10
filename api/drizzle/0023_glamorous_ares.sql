CREATE TABLE "admin_entitlement_grants" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"org_id" text NOT NULL,
	"type" text NOT NULL,
	"plan" text,
	"addon_id" text,
	"quantity" integer DEFAULT 1 NOT NULL,
	"starts_at" timestamp DEFAULT now() NOT NULL,
	"expires_at" timestamp NOT NULL,
	"reason" text,
	"granted_by" text,
	"revoked_at" timestamp,
	"revoked_by" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "admin_entitlement_grants_type_chk" CHECK ("admin_entitlement_grants"."type" in ('plan', 'addon')),
	CONSTRAINT "admin_entitlement_grants_shape_chk" CHECK (
      ("admin_entitlement_grants"."type" = 'plan' and "admin_entitlement_grants"."plan" in ('pro', 'team', 'scale', 'enterprise') and "admin_entitlement_grants"."addon_id" is null and "admin_entitlement_grants"."quantity" = 1)
      or
	      ("admin_entitlement_grants"."type" = 'addon' and "admin_entitlement_grants"."addon_id" is not null and "admin_entitlement_grants"."plan" is null and "admin_entitlement_grants"."quantity" between 1 and 10)
    ),
	CONSTRAINT "admin_entitlement_grants_window_chk" CHECK ("admin_entitlement_grants"."expires_at" > "admin_entitlement_grants"."starts_at")
);
--> statement-breakpoint
ALTER TABLE "admin_entitlement_grants" ADD CONSTRAINT "admin_entitlement_grants_org_id_organizations_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organizations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_entitlement_grants" ADD CONSTRAINT "admin_entitlement_grants_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "admin_entitlement_grants" ADD CONSTRAINT "admin_entitlement_grants_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "admin_entitlement_grants_org_idx" ON "admin_entitlement_grants" USING btree ("org_id");--> statement-breakpoint
CREATE INDEX "admin_entitlement_grants_active_idx" ON "admin_entitlement_grants" USING btree ("org_id","type","expires_at");
