ALTER TABLE "academic_documents" ADD COLUMN "invoice_id" uuid;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "free_replacement" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD COLUMN "replaces_id" uuid;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD CONSTRAINT "academic_documents_invoice_id_invoices_id_fk" FOREIGN KEY ("invoice_id") REFERENCES "public"."invoices"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "academic_documents" ADD CONSTRAINT "academic_documents_replaces_id_academic_documents_id_fk" FOREIGN KEY ("replaces_id") REFERENCES "public"."academic_documents"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "documents_invoice_uq" ON "academic_documents" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "documents_replaces_uq" ON "academic_documents" USING btree ("replaces_id");