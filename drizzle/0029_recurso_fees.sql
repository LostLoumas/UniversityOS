CREATE TABLE "recurso_fees" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"grade_sheet_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"invoice_id" uuid NOT NULL,
	"withdrawn_at" timestamp with time zone,
	"withdrawn_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "recurso_fees_withdrawal_chk" CHECK (("recurso_fees"."withdrawn_at" is null) = ("recurso_fees"."withdrawn_by" is null))
);
--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD CONSTRAINT "recurso_fees_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD CONSTRAINT "recurso_fees_grade_sheet_id_grade_sheets_id_fk" FOREIGN KEY ("grade_sheet_id") REFERENCES "public"."grade_sheets"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD CONSTRAINT "recurso_fees_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD CONSTRAINT "recurso_fees_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD CONSTRAINT "recurso_fees_withdrawn_by_users_id_fk" FOREIGN KEY ("withdrawn_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "recurso_fees_sheet_student_uq" ON "recurso_fees" USING btree ("grade_sheet_id","student_id");--> statement-breakpoint
CREATE UNIQUE INDEX "recurso_fees_invoice_uq" ON "recurso_fees" USING btree ("invoice_id");--> statement-breakpoint
CREATE INDEX "recurso_fees_tenant_student_idx" ON "recurso_fees" USING btree ("tenant_id","student_id");