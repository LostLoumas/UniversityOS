CREATE TABLE "lecturer_unavailability" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"lecturer_id" uuid NOT NULL,
	"weekday" smallint NOT NULL,
	"starts_at" time NOT NULL,
	"ends_at" time NOT NULL,
	"note" text,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rooms" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"name" text NOT NULL,
	"capacity" smallint,
	"active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "rooms_capacity_ck" CHECK ("rooms"."capacity" is null or "rooms"."capacity" > 0)
);
--> statement-breakpoint
ALTER TABLE "exam_sessions" ADD COLUMN "room_id" uuid;--> statement-breakpoint
ALTER TABLE "schedule_entries" ADD COLUMN "room_id" uuid;--> statement-breakpoint
ALTER TABLE "lecturer_unavailability" ADD CONSTRAINT "lecturer_unavailability_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lecturer_unavailability" ADD CONSTRAINT "lecturer_unavailability_lecturer_id_lecturers_id_fk" FOREIGN KEY ("lecturer_id") REFERENCES "public"."lecturers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lecturer_unavailability" ADD CONSTRAINT "lecturer_unavailability_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "lecturer_unavailability_idx" ON "lecturer_unavailability" USING btree ("tenant_id","lecturer_id","weekday");--> statement-breakpoint
CREATE UNIQUE INDEX "rooms_name_uq" ON "rooms" USING btree ("tenant_id",lower("name"));--> statement-breakpoint
ALTER TABLE "exam_sessions" ADD CONSTRAINT "exam_sessions_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "schedule_entries" ADD CONSTRAINT "schedule_entries_room_id_rooms_id_fk" FOREIGN KEY ("room_id") REFERENCES "public"."rooms"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Carry the free-text rooms over: one room per distinct name (ignoring case and
-- extra spaces), capacity left for the Secretaria to set.
INSERT INTO "rooms" ("tenant_id", "name")
SELECT DISTINCT ON (x."tenant_id", lower(x."name")) x."tenant_id", x."name"
FROM (
	SELECT "tenant_id", regexp_replace(btrim("room"), '\s+', ' ', 'g') AS "name" FROM "schedule_entries" WHERE "room" IS NOT NULL AND btrim("room") <> ''
	UNION ALL
	SELECT "tenant_id", regexp_replace(btrim("room"), '\s+', ' ', 'g') AS "name" FROM "exam_sessions" WHERE "room" IS NOT NULL AND btrim("room") <> ''
) x
ORDER BY x."tenant_id", lower(x."name"), x."name";--> statement-breakpoint
UPDATE "schedule_entries" se SET "room_id" = r."id" FROM "rooms" r
WHERE r."tenant_id" = se."tenant_id" AND lower(r."name") = lower(regexp_replace(btrim(se."room"), '\s+', ' ', 'g'));--> statement-breakpoint
UPDATE "exam_sessions" es SET "room_id" = r."id" FROM "rooms" r
WHERE r."tenant_id" = es."tenant_id" AND lower(r."name") = lower(regexp_replace(btrim(es."room"), '\s+', ' ', 'g'));
