CREATE TABLE "especial_admissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"grade_sheet_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"note" text,
	"granted_by" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "especial_admissions_reason_chk" CHECK ("especial_admissions"."reason" in ('trabalhador_estudante', 'finalista', 'doenca', 'maternidade', 'estatuto', 'outro')),
	CONSTRAINT "especial_admissions_note_chk" CHECK (("especial_admissions"."note" is null or char_length("especial_admissions"."note") between 1 and 300) and ("especial_admissions"."reason" not in ('estatuto', 'outro') or coalesce(char_length("especial_admissions"."note"), 0) >= 5))
);
--> statement-breakpoint
ALTER TABLE "especial_admissions" ADD CONSTRAINT "especial_admissions_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "especial_admissions" ADD CONSTRAINT "especial_admissions_grade_sheet_id_grade_sheets_id_fk" FOREIGN KEY ("grade_sheet_id") REFERENCES "public"."grade_sheets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "especial_admissions" ADD CONSTRAINT "especial_admissions_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "especial_admissions" ADD CONSTRAINT "especial_admissions_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "especial_admissions_sheet_student_uq" ON "especial_admissions" USING btree ("grade_sheet_id","student_id");--> statement-breakpoint
CREATE INDEX "especial_admissions_tenant_student_idx" ON "especial_admissions" USING btree ("tenant_id","student_id");