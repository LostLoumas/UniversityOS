-- Invigilators become people (docentes or Secretaria staff), not only docentes: carry each docente's user over.
ALTER TABLE "exam_invigilators" ADD COLUMN "user_id" uuid;--> statement-breakpoint
UPDATE "exam_invigilators" ei SET "user_id" = l."user_id" FROM "lecturers" l WHERE l."id" = ei."lecturer_id";--> statement-breakpoint
ALTER TABLE "exam_invigilators" ALTER COLUMN "user_id" SET NOT NULL;--> statement-breakpoint
ALTER TABLE "lecturer_unavailability" ADD COLUMN "on_date" date;--> statement-breakpoint
ALTER TABLE "rooms" ADD COLUMN "equipment" text[] DEFAULT '{}'::text[] NOT NULL;--> statement-breakpoint
ALTER TABLE "exam_invigilators" ADD CONSTRAINT "exam_invigilators_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "exam_invigilators_user_uq" ON "exam_invigilators" USING btree ("exam_id","user_id");--> statement-breakpoint
CREATE INDEX "exam_invigilators_user_idx" ON "exam_invigilators" USING btree ("tenant_id","user_id");