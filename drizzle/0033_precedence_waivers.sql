CREATE TABLE "precedence_waivers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"tenant_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"discipline_id" uuid NOT NULL,
	"reason" text NOT NULL,
	"granted_by" uuid NOT NULL,
	"granted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_by" uuid,
	"revoked_at" timestamp with time zone,
	CONSTRAINT "precedence_waivers_reason_chk" CHECK (length(trim("precedence_waivers"."reason")) >= 5)
);
--> statement-breakpoint
ALTER TABLE "precedence_waivers" ADD CONSTRAINT "precedence_waivers_tenant_id_institutions_id_fk" FOREIGN KEY ("tenant_id") REFERENCES "public"."institutions"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precedence_waivers" ADD CONSTRAINT "precedence_waivers_student_id_students_id_fk" FOREIGN KEY ("student_id") REFERENCES "public"."students"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precedence_waivers" ADD CONSTRAINT "precedence_waivers_discipline_id_disciplines_id_fk" FOREIGN KEY ("discipline_id") REFERENCES "public"."disciplines"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precedence_waivers" ADD CONSTRAINT "precedence_waivers_granted_by_users_id_fk" FOREIGN KEY ("granted_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "precedence_waivers" ADD CONSTRAINT "precedence_waivers_revoked_by_users_id_fk" FOREIGN KEY ("revoked_by") REFERENCES "public"."users"("id") ON DELETE no action ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "precedence_waivers_active_uq" ON "precedence_waivers" USING btree ("student_id","discipline_id") WHERE "precedence_waivers"."revoked_at" is null;--> statement-breakpoint
CREATE INDEX "precedence_waivers_tenant_idx" ON "precedence_waivers" USING btree ("tenant_id","student_id");