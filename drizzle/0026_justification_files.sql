CREATE TABLE "justification_files" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"justification_id" uuid NOT NULL,
	"file_name" text NOT NULL,
	"mime_type" text NOT NULL,
	"size_bytes" integer NOT NULL,
	"sha256" text NOT NULL,
	"content" "bytea" NOT NULL,
	"uploaded_by" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "justification_files_type_chk" CHECK ("justification_files"."mime_type" in ('application/pdf', 'image/jpeg', 'image/png')),
	CONSTRAINT "justification_files_size_chk" CHECK ("justification_files"."size_bytes" between 1 and 4194304 and octet_length("justification_files"."content") = "justification_files"."size_bytes")
);
--> statement-breakpoint
ALTER TABLE "justification_files" ADD CONSTRAINT "justification_files_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "justification_files" ADD CONSTRAINT "justification_files_justification_id_absence_justifications_id_fk" FOREIGN KEY ("justification_id") REFERENCES "public"."absence_justifications"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "justification_files" ADD CONSTRAINT "justification_files_uploaded_by_users_id_fk" FOREIGN KEY ("uploaded_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "justification_files_request_idx" ON "justification_files" USING btree ("tenant_id","justification_id");--> statement-breakpoint
-- A document is never changed, and is added or removed only while its request is still to be decided.
CREATE OR REPLACE FUNCTION "justification_files_guard"() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  request_status text;
BEGIN
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'Um documento de justificação não se altera.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  SELECT "status" INTO request_status FROM "absence_justifications"
    WHERE "id" = CASE WHEN TG_OP = 'DELETE' THEN OLD."justification_id" ELSE NEW."justification_id" END;
  IF request_status IS DISTINCT FROM 'pendente' THEN
    RAISE EXCEPTION 'O pedido de justificação já foi decidido: os documentos ficam como estão.' USING ERRCODE = 'insufficient_privilege';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;--> statement-breakpoint
CREATE TRIGGER "justification_files_guard" BEFORE INSERT OR UPDATE OR DELETE ON "justification_files" FOR EACH ROW EXECUTE FUNCTION "justification_files_guard"();
