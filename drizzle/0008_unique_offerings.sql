-- Hand-written check. Duplicate offerings may already hold grades and
-- attendance, so they are never merged automatically: stop with a clear
-- message naming them, for someone to resolve before upgrading.
DO $$
DECLARE dup text;
BEGIN
  SELECT string_agg(format('turma %s, disciplina %s, semestre %s', class_group_id, discipline_id, semester_id), '; ')
    INTO dup
    FROM (SELECT class_group_id, discipline_id, semester_id FROM offerings
          GROUP BY 1, 2, 3 HAVING count(*) > 1) d;
  IF dup IS NOT NULL THEN
    RAISE EXCEPTION 'Disciplinas abertas em duplicado (resolva antes de actualizar): %', dup;
  END IF;
END $$;--> statement-breakpoint
CREATE UNIQUE INDEX "offerings_class_discipline_semester_uq" ON "offerings" USING btree ("class_group_id","discipline_id","semester_id");