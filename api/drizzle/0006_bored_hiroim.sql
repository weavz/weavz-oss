DELETE FROM "app_event_routes"
WHERE "id" IN (
  SELECT "id"
  FROM (
    SELECT
      "id",
      row_number() OVER (
        PARTITION BY "trigger_source_id", "app_name", "event", "identifier_value"
        ORDER BY "created_at", "id"
      ) AS "rn"
    FROM "app_event_routes"
  ) "duplicates"
  WHERE "rn" > 1
);--> statement-breakpoint
CREATE UNIQUE INDEX "app_event_routes_trigger_event_identifier_idx" ON "app_event_routes" USING btree ("trigger_source_id","app_name","event","identifier_value");
