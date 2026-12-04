CREATE TYPE "public"."payment_status" AS ENUM('valida', 'anulada');--> statement-breakpoint
ALTER TYPE "public"."payment_method" ADD VALUE 'deposito';--> statement-breakpoint
CREATE TABLE "receipt_counters" (
	"tenant_id" uuid NOT NULL,
	"year" integer NOT NULL,
	"last_value" integer DEFAULT 0 NOT NULL,
	CONSTRAINT "receipt_counters_tenant_id_year_pk" PRIMARY KEY("tenant_id","year")
);
--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "cancelled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "cancelled_by" uuid;--> statement-breakpoint
ALTER TABLE "invoices" ADD COLUMN "cancellation_reason" text;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "verification_code" text DEFAULT upper(substr(md5(gen_random_uuid()::text), 1, 16)) NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "status" "payment_status" DEFAULT 'valida' NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "recorded_by" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "recorded_at" timestamp with time zone DEFAULT now() NOT NULL;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "reversed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "reversed_by" uuid;--> statement-breakpoint
ALTER TABLE "payments" ADD COLUMN "reversal_reason" text;--> statement-breakpoint
ALTER TABLE "receipt_counters" ADD CONSTRAINT "receipt_counters_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_cancelled_by_users_id_fk" FOREIGN KEY ("cancelled_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_recorded_by_users_id_fk" FOREIGN KEY ("recorded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_reversed_by_users_id_fk" FOREIGN KEY ("reversed_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
-- Backfill (hand-written). A reference identifies one charge: give any
-- duplicate a suffix so the unique index below can be created.
UPDATE "invoices" i SET "reference" = i."reference" || '-' || d.rn
FROM (
  SELECT "id", row_number() OVER (PARTITION BY "tenant_id", "reference" ORDER BY "created_at", "id") AS rn FROM "invoices"
) d
WHERE d."id" = i."id" AND d.rn > 1;--> statement-breakpoint
-- Charges cancelled before cancellations were recorded.
UPDATE "invoices" SET "cancelled_at" = "created_at", "cancellation_reason" = 'Anulada antes do registo de motivos'
WHERE "status" = 'anulada' AND "cancelled_at" IS NULL;--> statement-breakpoint
-- One source of truth: an invoice's status follows its valid payments.
UPDATE "invoices" i SET "status" = CASE
    WHEN i."amount_cents" > 0 AND coalesce(p.paid, 0) >= i."amount_cents" THEN 'paga'::invoice_status
    WHEN coalesce(p.paid, 0) > 0 THEN 'parcial'::invoice_status
    ELSE 'pendente'::invoice_status
  END
FROM "invoices" i2
LEFT JOIN (
  SELECT "invoice_id", sum("amount_cents") AS paid FROM "payments" WHERE "status" = 'valida' GROUP BY "invoice_id"
) p ON p."invoice_id" = i2."id"
WHERE i2."id" = i."id" AND i."status" <> 'anulada';--> statement-breakpoint
-- Continue each year's receipt numbering after the highest existing RC-YYYY/NNNNN.
INSERT INTO "receipt_counters" ("tenant_id", "year", "last_value")
SELECT "tenant_id",
  substring("receipt_number" from '^RC-([0-9]{4})/')::int,
  max(substring("receipt_number" from '^RC-[0-9]{4}/([0-9]+)$')::int)
FROM "payments"
WHERE "receipt_number" ~ '^RC-[0-9]{4}/[0-9]+$'
GROUP BY 1, 2;--> statement-breakpoint
CREATE UNIQUE INDEX "invoices_tenant_reference_uq" ON "invoices" USING btree ("tenant_id","reference");--> statement-breakpoint
CREATE INDEX "payments_invoice_idx" ON "payments" USING btree ("invoice_id");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_verification_uq" ON "payments" USING btree ("verification_code");--> statement-breakpoint
CREATE UNIQUE INDEX "payments_transaction_uq" ON "payments" USING btree ("tenant_id","method","transaction_ref") WHERE "payments"."status" = 'valida' and "payments"."transaction_ref" is not null;--> statement-breakpoint
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_cancellation_complete" CHECK (("invoices"."status" = 'anulada') = ("invoices"."cancelled_at" is not null));--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_amount_positive" CHECK ("payments"."amount_cents" > 0);--> statement-breakpoint
ALTER TABLE "payments" ADD CONSTRAINT "payments_reversal_complete" CHECK (("payments"."status" = 'anulada') = ("payments"."reversed_at" is not null and "payments"."reversal_reason" is not null));