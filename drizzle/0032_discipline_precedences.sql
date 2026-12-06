CREATE TABLE "discipline_precedences" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"discipline_id" uuid NOT NULL,
	"requires_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "discipline_precedences_self_chk" CHECK ("discipline_precedences"."discipline_id" <> "discipline_precedences"."requires_id")
);
--> statement-breakpoint
ALTER TABLE "discipline_precedences" ADD CONSTRAINT "discipline_precedences_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discipline_precedences" ADD CONSTRAINT "discipline_precedences_discipline_id_disciplines_id_fk" FOREIGN KEY ("discipline_id") REFERENCES "public"."disciplines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "discipline_precedences" ADD CONSTRAINT "discipline_precedences_requires_id_disciplines_id_fk" FOREIGN KEY ("requires_id") REFERENCES "public"."disciplines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "discipline_precedences_uq" ON "discipline_precedences" USING btree ("discipline_id","requires_id");--> statement-breakpoint
CREATE INDEX "discipline_precedences_requires_idx" ON "discipline_precedences" USING btree ("requires_id");