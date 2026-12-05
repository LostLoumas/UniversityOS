CREATE TABLE "lesson_cancellations" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"offering_id" uuid NOT NULL,
	"schedule_entry_id" uuid NOT NULL,
	"on_date" date NOT NULL,
	"reason" text NOT NULL,
	"cancelled_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "teaching_breaks" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"starts_on" date NOT NULL,
	"ends_on" date NOT NULL,
	"label" text NOT NULL,
	"kind" text DEFAULT 'feriado' NOT NULL,
	"faculty_id" uuid,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "teaching_breaks_dates_ck" CHECK ("teaching_breaks"."ends_on" >= "teaching_breaks"."starts_on")
);
--> statement-breakpoint
ALTER TABLE "lesson_cancellations" ADD CONSTRAINT "lesson_cancellations_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_cancellations" ADD CONSTRAINT "lesson_cancellations_offering_id_offerings_id_fk" FOREIGN KEY ("offering_id") REFERENCES "public"."offerings"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_cancellations" ADD CONSTRAINT "lesson_cancellations_schedule_entry_id_schedule_entries_id_fk" FOREIGN KEY ("schedule_entry_id") REFERENCES "public"."schedule_entries"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "lesson_cancellations" ADD CONSTRAINT "lesson_cancellations_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teaching_breaks" ADD CONSTRAINT "teaching_breaks_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teaching_breaks" ADD CONSTRAINT "teaching_breaks_faculty_id_faculties_id_fk" FOREIGN KEY ("faculty_id") REFERENCES "public"."faculties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "teaching_breaks" ADD CONSTRAINT "teaching_breaks_created_by_users_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "lesson_cancellations_slot_uq" ON "lesson_cancellations" USING btree ("schedule_entry_id","on_date");--> statement-breakpoint
CREATE INDEX "lesson_cancellations_tenant_idx" ON "lesson_cancellations" USING btree ("tenant_id","offering_id","on_date");--> statement-breakpoint
CREATE INDEX "teaching_breaks_tenant_idx" ON "teaching_breaks" USING btree ("tenant_id","starts_on");