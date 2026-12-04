CREATE TYPE "public"."attendance_session_status" AS ENUM('rascunho', 'submetida');--> statement-breakpoint
CREATE TYPE "public"."justification_status" AS ENUM('pendente', 'aceite', 'recusada');--> statement-breakpoint
ALTER TYPE "public"."attendance_status" ADD VALUE 'atraso';--> statement-breakpoint
CREATE TABLE "absence_justifications" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"record_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"status" "justification_status" DEFAULT 'pendente' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"reviewed_by" uuid,
	"reviewed_at" timestamp with time zone,
	"review_note" text,
	CONSTRAINT "absence_justifications_review_chk" CHECK (("absence_justifications"."status" = 'pendente') = ("absence_justifications"."reviewed_at" is null))
);
--> statement-breakpoint
CREATE TABLE "attendance_alerts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"offering_id" uuid NOT NULL,
	"level" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_audit_log" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"session_id" uuid NOT NULL,
	"student_id" uuid,
	"action" text NOT NULL,
	"old_value" text,
	"new_value" text,
	"reason" text,
	"actor_user_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "attendance_sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"offering_id" uuid NOT NULL,
	"schedule_entry_id" uuid,
	"session_date" date NOT NULL,
	"starts_at" time NOT NULL,
	"ends_at" time,
	"kind" text DEFAULT 'teorica' NOT NULL,
	"topic" text,
	"status" "attendance_session_status" DEFAULT 'rascunho' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"submitted_by" uuid,
	"submitted_at" timestamp with time zone,
	CONSTRAINT "attendance_sessions_submitted_chk" CHECK (("attendance_sessions"."status" = 'submetida') = ("attendance_sessions"."submitted_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "attendance_records" ADD COLUMN "session_id" uuid;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD COLUMN "recorded_by" uuid;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD COLUMN "recorded_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD COLUMN "updated_by" uuid;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD COLUMN "updated_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
-- Backfill (hand-written). Attendance recorded before this module becomes
-- submitted lessons: one per offering and day, starting at the timetable slot
-- for that weekday (or 08:00 when the timetable has none). No record is
-- created or changed; each is only linked to its lesson.
INSERT INTO "attendance_sessions" ("tenant_id", "offering_id", "schedule_entry_id", "session_date", "starts_at", "ends_at", "kind", "status", "submitted_at", "created_at", "updated_at")
SELECT d."tenant_id", d."offering_id", se."id", d."session_date",
  coalesce(se."starts_at", time '08:00'), se."ends_at", coalesce(se."kind", 'teorica'), 'submetida',
  (d."session_date" + coalesce(se."starts_at", time '08:00')) AT TIME ZONE 'Africa/Luanda',
  now(), now()
FROM (SELECT DISTINCT "tenant_id", "offering_id", "session_date" FROM "attendance_records") d
LEFT JOIN LATERAL (
  SELECT s."id", s."starts_at", s."ends_at", s."kind" FROM "schedule_entries" s
  WHERE s."offering_id" = d."offering_id" AND s."weekday" = extract(isodow FROM d."session_date")
  ORDER BY s."starts_at" LIMIT 1
) se ON true;--> statement-breakpoint
UPDATE "attendance_records" r SET "session_id" = s."id"
FROM "attendance_sessions" s
WHERE s."offering_id" = r."offering_id" AND s."session_date" = r."session_date";--> statement-breakpoint
-- A student had at most one mark per lesson; should an older database hold two
-- for the same day, keep one (the lowest id) so the unique index can be built.
DELETE FROM "attendance_records" r USING "attendance_records" o
WHERE o."session_id" = r."session_id" AND o."student_id" = r."student_id" AND o."id" < r."id";--> statement-breakpoint
ALTER TABLE "attendance_records" ALTER COLUMN "session_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "absence_justifications" ADD CONSTRAINT "absence_justifications_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_justifications" ADD CONSTRAINT "absence_justifications_record_id_attendance_records_id_fk" FOREIGN KEY ("record_id") REFERENCES "public"."attendance_records"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_justifications" ADD CONSTRAINT "absence_justifications_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "absence_justifications" ADD CONSTRAINT "absence_justifications_reviewed_by_users_id_fk" FOREIGN KEY ("reviewed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_alerts" ADD CONSTRAINT "attendance_alerts_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_alerts" ADD CONSTRAINT "attendance_alerts_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_alerts" ADD CONSTRAINT "attendance_alerts_offering_id_offerings_id_fk" FOREIGN KEY ("offering_id") REFERENCES "public"."offerings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_audit_log" ADD CONSTRAINT "attendance_audit_log_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_audit_log" ADD CONSTRAINT "attendance_audit_log_session_id_attendance_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."attendance_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_audit_log" ADD CONSTRAINT "attendance_audit_log_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_audit_log" ADD CONSTRAINT "attendance_audit_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_offering_id_offerings_id_fk" FOREIGN KEY ("offering_id") REFERENCES "public"."offerings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_schedule_entry_id_schedule_entries_id_fk" FOREIGN KEY ("schedule_entry_id") REFERENCES "public"."schedule_entries"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_sessions" ADD CONSTRAINT "attendance_sessions_submitted_by_users_id_fk" FOREIGN KEY ("submitted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "absence_justifications_pending_uq" ON "absence_justifications" USING btree ("record_id") WHERE "absence_justifications"."status" = 'pendente';--> statement-breakpoint
CREATE INDEX "absence_justifications_tenant_idx" ON "absence_justifications" USING btree ("tenant_id","status");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_alerts_uq" ON "attendance_alerts" USING btree ("student_id","offering_id","level");--> statement-breakpoint
CREATE INDEX "attendance_audit_session_idx" ON "attendance_audit_log" USING btree ("tenant_id","session_id");--> statement-breakpoint
CREATE INDEX "attendance_audit_student_idx" ON "attendance_audit_log" USING btree ("tenant_id","student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_sessions_lesson_uq" ON "attendance_sessions" USING btree ("offering_id","session_date","starts_at");--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_sessions_slot_uq" ON "attendance_sessions" USING btree ("schedule_entry_id","session_date");--> statement-breakpoint
CREATE INDEX "attendance_sessions_tenant_idx" ON "attendance_sessions" USING btree ("tenant_id","offering_id","session_date");--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_session_id_attendance_sessions_id_fk" FOREIGN KEY ("session_id") REFERENCES "public"."attendance_sessions"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "attendance_records" ADD CONSTRAINT "attendance_records_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "attendance_records_session_student_uq" ON "attendance_records" USING btree ("session_id","student_id");--> statement-breakpoint
CREATE INDEX "attendance_offering_idx" ON "attendance_records" USING btree ("tenant_id","offering_id");