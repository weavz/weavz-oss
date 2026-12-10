ALTER TABLE "connections" ADD COLUMN "last_used_at" timestamp;--> statement-breakpoint
CREATE INDEX "connections_org_last_used_idx" ON "connections" USING btree ("org_id","last_used_at");