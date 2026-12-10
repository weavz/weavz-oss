DROP INDEX "input_partials_workspace_integration_action_idx";--> statement-breakpoint
DROP INDEX "input_partials_workspace_integration_trigger_idx";--> statement-breakpoint
ALTER TABLE "input_partials" ADD COLUMN "workspace_integration_id" uuid;--> statement-breakpoint
ALTER TABLE "input_partials" ADD COLUMN "integration_alias" text;--> statement-breakpoint
WITH ranked_matches AS (
  SELECT
    p.id AS partial_id,
    wi.id AS workspace_integration_id,
    wi.alias AS integration_alias,
    count(*) OVER (PARTITION BY p.id) AS match_count,
    row_number() OVER (
      PARTITION BY p.id
      ORDER BY CASE WHEN wi.alias = p.integration_name THEN 0 ELSE 1 END, wi.created_at ASC, wi.id ASC
    ) AS rn
  FROM "input_partials" p
  JOIN "workspace_integrations" wi
    ON wi.workspace_id = p.workspace_id
   AND wi.integration_name = p.integration_name
)
UPDATE "input_partials" p
SET
  workspace_integration_id = ranked_matches.workspace_integration_id,
  integration_alias = ranked_matches.integration_alias
FROM ranked_matches
WHERE p.id = ranked_matches.partial_id
  AND ranked_matches.rn = 1
  AND (
    ranked_matches.match_count = 1
    OR ranked_matches.integration_alias = p.integration_name
  );--> statement-breakpoint
ALTER TABLE "input_partials" ADD CONSTRAINT "input_partials_workspace_integration_id_workspace_integrations_id_fk" FOREIGN KEY ("workspace_integration_id") REFERENCES "public"."workspace_integrations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "input_partials_workspace_integration_id_idx" ON "input_partials" USING btree ("workspace_integration_id");--> statement-breakpoint
CREATE INDEX "input_partials_workspace_integration_action_idx" ON "input_partials" USING btree ("workspace_id","integration_name","integration_alias","action_name");--> statement-breakpoint
CREATE INDEX "input_partials_workspace_integration_trigger_idx" ON "input_partials" USING btree ("workspace_id","integration_name","integration_alias","trigger_name");
