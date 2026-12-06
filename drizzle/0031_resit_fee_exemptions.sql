ALTER TABLE "recurso_fees" ADD COLUMN "exempted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD COLUMN "exempted_by" uuid;--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD COLUMN "exemption_reason" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "resit_fee_exemption" text;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "resit_fee_exempt_by" uuid;--> statement-breakpoint
ALTER TABLE "students" ADD COLUMN "resit_fee_exempt_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD CONSTRAINT "recurso_fees_exempted_by_users_id_fk" FOREIGN KEY ("exempted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_resit_fee_exempt_by_users_id_fk" FOREIGN KEY ("resit_fee_exempt_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD CONSTRAINT "recurso_fees_exemption_chk" CHECK (("recurso_fees"."exempted_at" is null) = ("recurso_fees"."exempted_by" is null) and ("recurso_fees"."exempted_at" is null) = ("recurso_fees"."exemption_reason" is null) and coalesce(char_length("recurso_fees"."exemption_reason") between 5 and 300, true));--> statement-breakpoint
ALTER TABLE "students" ADD CONSTRAINT "students_resit_exemption_chk" CHECK (("students"."resit_fee_exemption" is null) = ("students"."resit_fee_exempt_by" is null) and ("students"."resit_fee_exemption" is null) = ("students"."resit_fee_exempt_at" is null) and coalesce(char_length("students"."resit_fee_exemption") between 5 and 300, true));