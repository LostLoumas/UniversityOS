DROP INDEX "especial_admissions_sheet_student_uq";--> statement-breakpoint
ALTER TABLE "especial_admissions" ADD COLUMN "removed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "especial_admissions" ADD COLUMN "removed_by" uuid;--> statement-breakpoint
ALTER TABLE "especial_admissions" ADD COLUMN "removal_reason" text;--> statement-breakpoint
ALTER TABLE "especial_admissions" ADD CONSTRAINT "especial_admissions_removed_by_users_id_fk" FOREIGN KEY ("removed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "especial_admissions_sheet_student_uq" ON "especial_admissions" USING btree ("grade_sheet_id","student_id") WHERE "especial_admissions"."removed_at" is null;--> statement-breakpoint
ALTER TABLE "especial_admissions" ADD CONSTRAINT "especial_admissions_removal_chk" CHECK (("especial_admissions"."removed_at" is null and "especial_admissions"."removed_by" is null and "especial_admissions"."removal_reason" is null) or ("especial_admissions"."removed_at" is not null and "especial_admissions"."removed_by" is not null and char_length("especial_admissions"."removal_reason") between 5 and 300));