-- The activity log and the grade history are append-only: the database itself
-- refuses to change or delete their rows, whatever the application does.
-- One exception: when a person's account is deleted, audit_log keeps their
-- entries with the link to the account cleared (actor_user_id ON DELETE SET NULL).
CREATE OR REPLACE FUNCTION "audit_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND TG_TABLE_NAME = 'audit_log' AND NEW."actor_user_id" IS NULL
     AND (to_jsonb(NEW) - 'actor_user_id') = (to_jsonb(OLD) - 'actor_user_id') THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'O registo % não pode ser alterado nem apagado.', TG_TABLE_NAME USING ERRCODE = 'insufficient_privilege';
END
$$;--> statement-breakpoint
CREATE TRIGGER "audit_log_append_only" BEFORE UPDATE OR DELETE ON "audit_log" FOR EACH ROW EXECUTE FUNCTION "audit_append_only"();--> statement-breakpoint
CREATE TRIGGER "audit_log_no_truncate" BEFORE TRUNCATE ON "audit_log" FOR EACH STATEMENT EXECUTE FUNCTION "audit_append_only"();--> statement-breakpoint
CREATE TRIGGER "grade_audit_log_append_only" BEFORE UPDATE OR DELETE ON "grade_audit_log" FOR EACH ROW EXECUTE FUNCTION "audit_append_only"();--> statement-breakpoint
CREATE TRIGGER "grade_audit_log_no_truncate" BEFORE TRUNCATE ON "grade_audit_log" FOR EACH STATEMENT EXECUTE FUNCTION "audit_append_only"();
