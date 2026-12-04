ALTER TYPE "public"."document_status" ADD VALUE 'levantado';--> statement-breakpoint
ALTER TYPE "public"."document_status" ADD VALUE 'recusado';--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "purpose" text;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "processed_by" uuid;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "processed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "issued_by" uuid;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "collected_by" uuid;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "collected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "rejected_by" uuid;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "rejected_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "rejection_reason" text;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "verification_code" text;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "content" jsonb;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD CONSTRAINT "academic_documents_processed_by_users_id_fk" FOREIGN KEY ("processed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD CONSTRAINT "academic_documents_issued_by_users_id_fk" FOREIGN KEY ("issued_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD CONSTRAINT "academic_documents_collected_by_users_id_fk" FOREIGN KEY ("collected_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD CONSTRAINT "academic_documents_rejected_by_users_id_fk" FOREIGN KEY ("rejected_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "documents_verification_uq" ON "academic_documents" USING btree ("verification_code");--> statement-breakpoint
-- Hand-written: before the one-open-request rule, repeated clicks made
-- identical open requests (same student, same kind). Keep the oldest of each;
-- the others carry nothing but the time of the repeated click.
DELETE FROM "academic_documents" d
 USING "academic_documents" k
 WHERE d.student_id = k.student_id AND d.kind = k.kind
   AND d.status IN ('solicitado', 'em_processamento') AND k.status IN ('solicitado', 'em_processamento')
   AND (d.created_at, d.id) > (k.created_at, k.id);--> statement-breakpoint
CREATE UNIQUE INDEX "documents_open_request_uq" ON "academic_documents" USING btree ("student_id","kind") WHERE "academic_documents"."status" in ('solicitado', 'em_processamento');