ALTER TABLE "grade_sheets" ADD COLUMN "rules_snapshot" jsonb;--> statement-breakpoint
-- Pautas already validated or published keep the rules they were validated under:
-- the regulation they recorded or, if none, the university's default, as it stands now.
UPDATE "grade_sheets" AS gs
SET "rules_snapshot" = jsonb_build_object(
  'name', g."name",
  'rules', jsonb_build_object(
    'scaleMin', g."scale_min",
    'scaleMax', g."scale_max",
    'passMark', g."pass_mark",
    'continuousWeight', g."continuous_weight",
    'examWeight', g."exam_weight",
    'examAdmissionMin', g."exam_admission_min",
    'exemptionMin', g."exemption_min",
    'examMin', g."exam_min",
    'rounding', g."rounding",
    'decimals', g."decimals"
  )
)
FROM "grading_schemes" AS g
WHERE gs."status" IN ('validada', 'publicada')
  AND g."tenant_id" = gs."tenant_id"
  AND g."id" = COALESCE(
    gs."grading_scheme_id",
    (SELECT d."id" FROM "grading_schemes" AS d WHERE d."tenant_id" = gs."tenant_id" AND d."is_default" LIMIT 1)
  );
