ALTER TABLE "exam_invigilators" DROP CONSTRAINT "exam_invigilators_lecturer_id_lecturers_id_fk";
--> statement-breakpoint
DROP INDEX "exam_invigilators_uq";--> statement-breakpoint
DROP INDEX "exam_invigilators_lecturer_idx";--> statement-breakpoint
ALTER TABLE "exam_invigilators" DROP COLUMN "lecturer_id";