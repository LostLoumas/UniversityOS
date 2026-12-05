ALTER TYPE "public"."document_status" ADD VALUE 'anulado';--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "annulled_by" uuid;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "annulled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "annulment_reason" text;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD CONSTRAINT "academic_documents_annulled_by_users_id_fk" FOREIGN KEY ("annulled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;