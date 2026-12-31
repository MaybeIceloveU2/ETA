ALTER TABLE "gps_logs" ADD COLUMN "route_id" text;--> statement-breakpoint
ALTER TABLE "gps_logs" ADD COLUMN "direction" smallint;--> statement-breakpoint
ALTER TABLE "gps_logs" ADD CONSTRAINT "gps_logs_route_id_routes_id_fk" FOREIGN KEY ("route_id") REFERENCES "public"."routes"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "gps_logs_route_direction_time_idx" ON "gps_logs" USING btree ("route_id","direction","recorded_at");