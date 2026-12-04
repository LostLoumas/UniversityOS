ALTER TABLE "payments" ADD COLUMN "request_key" text;--> statement-breakpoint
CREATE UNIQUE INDEX "payments_request_key_uq" ON "payments" USING btree ("tenant_id","request_key");