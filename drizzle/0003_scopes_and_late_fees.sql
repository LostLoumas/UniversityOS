ALTER TABLE "invoices" ADD COLUMN "penalty_for_id" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "reminder_sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "scope_faculty_id" uuid;--> statement-breakpoint
ALTER TABLE "users" ADD COLUMN "scope_course_id" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_penalty_for_id_invoices_id_fk" FOREIGN KEY ("penalty_for_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_scope_faculty_id_faculties_id_fk" FOREIGN KEY ("scope_faculty_id") REFERENCES "public"."faculties"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_scope_course_id_courses_id_fk" FOREIGN KEY ("scope_course_id") REFERENCES "public"."courses"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_penalty_for_uq" ON "invoices" USING btree ("penalty_for_id");--> statement-breakpoint
ALTER TABLE "users" ADD CONSTRAINT "users_single_scope" CHECK ("users"."scope_faculty_id" is null or "users"."scope_course_id" is null);