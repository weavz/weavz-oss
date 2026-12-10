CREATE TABLE "skills" (
  "id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
  "org_id" text NOT NULL CONSTRAINT "skills_org_id_organizations_id_fk" REFERENCES "organizations"("id") ON DELETE CASCADE,
  "workspace_id" uuid NOT NULL CONSTRAINT "skills_workspace_id_workspaces_id_fk" REFERENCES "workspaces"("id") ON DELETE CASCADE,
  "scope" text NOT NULL DEFAULT 'end_user',
  "end_user_id" uuid CONSTRAINT "skills_end_user_id_end_users_id_fk" REFERENCES "end_users"("id") ON DELETE CASCADE,
  "slug" text NOT NULL,
  "name" text NOT NULL,
  "description" text NOT NULL DEFAULT '',
  "markdown" text NOT NULL,
  "tags" jsonb NOT NULL DEFAULT '[]'::jsonb,
  "enabled" boolean NOT NULL DEFAULT true,
  "version" integer NOT NULL DEFAULT 1,
  "created_at" timestamp NOT NULL DEFAULT now(),
  "updated_at" timestamp NOT NULL DEFAULT now(),
  CONSTRAINT "skills_scope_owner_check" CHECK (
    ("scope" = 'end_user' AND "end_user_id" IS NOT NULL) OR
    ("scope" = 'workspace' AND "end_user_id" IS NULL)
  ),
  CONSTRAINT "skills_markdown_size_check" CHECK (octet_length("markdown") BETWEEN 1 AND 65536),
  CONSTRAINT "skills_version_check" CHECK ("version" > 0),
  CONSTRAINT "skills_tags_array_check" CHECK (jsonb_typeof("tags") = 'array')
);
--> statement-breakpoint
CREATE INDEX "skills_library_updated_idx" ON "skills" ("org_id", "workspace_id", "scope", "end_user_id", "updated_at");
--> statement-breakpoint
CREATE UNIQUE INDEX "skills_personal_slug_idx" ON "skills" ("org_id", "workspace_id", "end_user_id", "slug") WHERE "scope" = 'end_user';
--> statement-breakpoint
CREATE UNIQUE INDEX "skills_workspace_slug_idx" ON "skills" ("org_id", "workspace_id", "slug") WHERE "scope" = 'workspace';
