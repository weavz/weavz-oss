ALTER TABLE "input_partials" ADD COLUMN "trigger_name" text;
CREATE INDEX "input_partials_workspace_integration_trigger_idx" ON "input_partials" USING btree ("workspace_id","integration_name","trigger_name");
ALTER TABLE "input_partials" ADD CONSTRAINT "input_partials_single_operation_scope_chk" CHECK ("action_name" is null or "trigger_name" is null);
