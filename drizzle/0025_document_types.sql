CREATE TABLE "document_types" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"code" text NOT NULL,
	"label" text NOT NULL,
	"hint" text NOT NULL,
	"days" smallint NOT NULL,
	"fee_cents" integer DEFAULT 0 NOT NULL,
	"model" text NOT NULL,
	"body" text,
	"requestable" boolean DEFAULT true NOT NULL,
	"position" smallint DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid,
	"updated_at" timestamp with time zone,
	CONSTRAINT "document_types_days_ck" CHECK ("document_types"."days" between 1 and 60),
	CONSTRAINT "document_types_fee_ck" CHECK ("document_types"."fee_cents" >= 0),
	CONSTRAINT "document_types_body_ck" CHECK (("document_types"."model" = 'texto') = ("document_types"."body" is not null))
);
--> statement-breakpoint
ALTER TABLE "document_types" ADD CONSTRAINT "document_types_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "document_types" ADD CONSTRAINT "document_types_updated_by_users_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "document_types_code_uq" ON "document_types" USING btree ("tenant_id","code");--> statement-breakpoint
CREATE UNIQUE INDEX "document_types_label_uq" ON "document_types" USING btree ("tenant_id",lower("label"));--> statement-breakpoint
-- Every university keeps the four kinds that were fixed in code, with the emolumentos it had set in its settings.
INSERT INTO "document_types" ("tenant_id", "code", "label", "hint", "days", "fee_cents", "model", "requestable", "position")
SELECT i."id", k."code", k."label", k."hint", k."days",
  CASE WHEN (i."settings"->'documentFees'->>k."code") ~ '^[0-9]+$' THEN (i."settings"->'documentFees'->>k."code")::integer ELSE 0 END,
  k."model", k."requestable", k."position"
FROM "institutions" i
CROSS JOIN (VALUES
  ('declaracao_matricula', 'Declaração de matrícula', 'Confirma que está matriculado neste ano lectivo, no seu curso e ano.', 3, 'matricula', true, 1),
  ('declaracao_frequencia', 'Declaração de frequência', 'Confirma que frequenta as aulas do ano lectivo em curso, na sua turma.', 3, 'frequencia', true, 2),
  ('certificado_notas', 'Certificado de notas', 'As disciplinas concluídas, com a nota final de cada uma e a média.', 10, 'notas', true, 3),
  ('historico', 'Histórico académico', 'Todas as disciplinas com pauta publicada.', 10, 'historico', false, 4)
) AS k("code", "label", "hint", "days", "model", "requestable", "position");--> statement-breakpoint
-- The emolumentos now live on each kind.
UPDATE "institutions" SET "settings" = "settings" - 'documentFees' WHERE "settings" ? 'documentFees';--> statement-breakpoint
ALTER TABLE "academic_documents" ADD CONSTRAINT "documents_kind_fk" FOREIGN KEY ("tenant_id","kind") REFERENCES "public"."document_types"("tenant_id","code") ON DELETE no action ON UPDATE no action;