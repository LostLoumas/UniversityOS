DROP INDEX "recurso_fees_sheet_student_uq";--> statement-breakpoint
DROP INDEX "recurso_fees_invoice_uq";--> statement-breakpoint
ALTER TABLE "fee_plans" ADD COLUMN "recurso_fee_cents" bigint;--> statement-breakpoint
ALTER TABLE "fee_plans" ADD COLUMN "especial_fee_cents" bigint;--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD COLUMN "withdrawal_reason" text;--> statement-breakpoint
CREATE UNIQUE INDEX "recurso_fees_sheet_student_uq" ON "recurso_fees" USING btree ("grade_sheet_id","student_id") WHERE "recurso_fees"."withdrawn_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "recurso_fees_invoice_uq" ON "recurso_fees" USING btree ("invoice_id") WHERE "recurso_fees"."withdrawn_at" is null;--> statement-breakpoint
ALTER TABLE "fee_plans" ADD CONSTRAINT "fee_plans_resit_fees_chk" CHECK (coalesce("fee_plans"."recurso_fee_cents", 0) between 0 and 100000000 and coalesce("fee_plans"."especial_fee_cents", 0) between 0 and 100000000);--> statement-breakpoint
ALTER TABLE "recurso_fees" ADD CONSTRAINT "recurso_fees_reason_chk" CHECK ("recurso_fees"."withdrawal_reason" is null or ("recurso_fees"."withdrawn_at" is not null and char_length("recurso_fees"."withdrawal_reason") between 5 and 300));