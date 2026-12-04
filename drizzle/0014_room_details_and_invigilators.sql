CREATE TABLE "exam_invigilators" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"exam_id" uuid NOT NULL,
	"lecturer_id" uuid NOT NULL,
	"assigned_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "lecturer_unavailability" ADD COLUMN "semester_id" uuid;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "kind" text DEFAULT 'sala' NOT NULL;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "building" text;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "faculty_id" uuid;--> statement-breakpoint
ALTER TABLE "exam_invigilators" ADD CONSTRAINT "exam_invigilators_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_invigilators" ADD CONSTRAINT "exam_invigilators_exam_id_exam_sessions_id_fk" FOREIGN KEY ("exam_id") REFERENCES "public"."exam_sessions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_invigilators" ADD CONSTRAINT "exam_invigilators_lecturer_id_lecturers_id_fk" FOREIGN KEY ("lecturer_id") REFERENCES "public"."lecturers"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "exam_invigilators" ADD CONSTRAINT "exam_invigilators_assigned_by_users_id_fk" FOREIGN KEY ("assigned_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "exam_invigilators_uq" ON "exam_invigilators" USING btree ("exam_id","lecturer_id");--> statement-breakpoint
CREATE INDEX "exam_invigilators_lecturer_idx" ON "exam_invigilators" USING btree ("tenant_id","lecturer_id");--> statement-breakpoint
ALTER TABLE "lecturer_unavailability" ADD CONSTRAINT "lecturer_unavailability_semester_id_semesters_id_fk" FOREIGN KEY ("semester_id") REFERENCES "public"."semesters"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "rooms" ADD CONSTRAINT "rooms_faculty_id_faculties_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "public"."faculties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Rooms carried over from free text: guess the kind from the name; the Secretaria can correct it.
UPDATE "rooms" SET "kind" = 'laboratorio' WHERE "name" ~* '^lab';--> statement-breakpoint
UPDATE "rooms" SET "kind" = 'anfiteatro' WHERE "name" ~* '^anfiteatro';
