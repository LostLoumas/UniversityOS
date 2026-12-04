# Running UniversityOS in production

How to deploy, watch, back up, restore and roll back a university's portal. The demo (`DEMO_MODE=true`, embedded database) needs none of this.

## What a deployment needs

- **PostgreSQL**, reachable from the app through `DATABASE_URL`. The tests run on PGlite (PostgreSQL 17 compiled to WebAssembly), so use 17 or newer; nothing has been tested on a PostgreSQL server yet. Daily backups (below) are kept somewhere other than the database server.
- **The app**: Node.js 24 (what CI uses), running `npm run build` once per release and then `npm start`. More than one instance may run behind a load balancer: sessions and throttling live in the database.
- **A proxy in front** that terminates HTTPS and sets `X-Forwarded-For` (sign-in throttling counts per address).
- **A scheduler** calling the daily task (fee reminders, late fees, purging old sessions).

| Variable | Required | Purpose |
|---|---|---|
| `DATABASE_URL` | yes | PostgreSQL connection string. |
| `PUBLIC_URL` | yes | The portal's address, e.g. `https://portal.universidade.ao`, printed on slips and receipts. |
| `CRON_SECRET` | for the daily task | Shared secret for `/api/tarefas/propinas`. |
| `ERROR_REPORT_URL` | no | Where server errors are also POSTed as JSON (an error-tracking service's ingestion webhook). |
| `RELEASE` | no | A release name or commit, added to every error report. |
| `MIGRATE_ON_START` | no | `true` lets the app apply migrations itself when it starts. Only for a single instance; see below. |
| `DEFAULT_TENANT_SLUG` | no | Which university the deployment serves (default `palanca`). |

Without `DATABASE_URL` or `PUBLIC_URL` (and without `DEMO_MODE=true`), the server refuses to start and logs what is missing.

## Deploying a release

1. **Back up** the database (below). A migration can't be undone by the app.
2. **Build**: `npm ci && npm run build`.
3. **Migrate**: `DATABASE_URL=… npm run db:migrate`. It applies the pending migrations in `drizzle/` in order, inside the database's own bookkeeping table (`drizzle.__drizzle_migrations`), and exits with an error if one fails. Run it once per release, from one place, before any new instance starts.
4. **Start** the new instances (`npm start`) and stop the old ones.
5. **Check** `/api/saude` answers 200 (below).

The app does not migrate PostgreSQL by itself in production: several instances starting together would race to change the tables. It checks instead that the database has every migration it was built with, and refuses to start if not (the error names the missing migration and says to run `npm run db:migrate`). On a single-instance server you may set `MIGRATE_ON_START=true` to skip step 3.

Migrations so far only add tables, columns and constraints, so the previous release keeps working against a migrated database. Keep it that way: when a column must go, remove its use in one release and the column in the next.

## Watching it

- **Health check**: `GET /api/saude`. 200 with `{"estado":"ok","migracao":"0020_resit_rule","ms":3}` when the database answers and has every migration; 503 with `{"estado":"indisponivel","motivo":"base_de_dados"}` or `"migracoes_em_falta"` otherwise. Public, cached by nobody, and says nothing more; the cause goes to the server log. Point the load balancer's health check and the uptime monitor at it.
- **Errors**: every server error (page, server action or API route) is written to stderr as one JSON line: time, message, error name, digest, the first lines of the stack, method, path without the query string, route and kind, and `RELEASE`. Request headers, cookies and query strings are never included, since they can carry sessions or personal data. With `ERROR_REPORT_URL`, the same record is POSTed there (3-second timeout; a failed report is dropped, never retried). The digest is the one shown to the user on the error page, so a reported problem can be matched to its log line.
- **Daily task**: `GET` or `POST /api/tarefas/propinas` with `Authorization: Bearer $CRON_SECRET`, once a day (early morning, Luanda time). It answers with how many reminders and late fees it created.
- **Activity log**: *Administração → Actividade* lists every sign-in, account and permission change, pauta step, payment and settings change. The `audit_log` and `grade_audit_log` tables refuse updates and deletes in the database itself (migration `0019`), so the log can't be edited even by the app's own database user. Only a user who can drop triggers can, and that should not be the user in `DATABASE_URL`.

## Backups

Take a full logical backup at least once a day, and before every deploy:

```bash
pg_dump --format=custom --no-owner --file="universityos-$(date +%Y%m%d-%H%M).dump" "$DATABASE_URL"
```

- Keep 14 daily, 8 weekly and 12 monthly copies, encrypted, on storage outside the database server (another provider or region).
- The dump holds personal data (names, BI numbers, phone numbers, grades, payments): store it like the database, with access limited to the people who may restore it.
- If the provider offers point-in-time recovery (WAL archiving), turn it on as well: a daily dump can lose up to a day of payments and grades.
- **Test a restore every month** into a scratch database (below) and open the portal against it. A backup that was never restored is not a backup.

## Restoring

Restore into a **new, empty database**, never over the live one:

```bash
createdb universityos_restore
pg_restore --no-owner --exit-on-error --dbname="postgres://…/universityos_restore" universityos-20261204-0300.dump
```

Then:

1. Start one instance of the same release against it (`DATABASE_URL=…/universityos_restore`) and check `/api/saude` and a few pages: a student's grades, the Tesouraria's latest receipts, the activity log.
2. If the dump is from an older release, run `npm run db:migrate` against the restored database first.
3. Point `DATABASE_URL` of every instance at the restored database and restart them. Keep the old database until you are sure.
4. Payments and grades recorded after the backup are gone: tell the Tesouraria and the Secretaria the time of the backup, so they record them again from their paper receipts and pautas.

The append-only triggers on the audit tables are restored after the data (`pg_restore` loads triggers last), so a restore is not blocked by them.

## Rolling back

- **The app**: start the previous release's build against the same database. This works because migrations only add (see *Deploying a release*).
- **A migration**: the app has no down migrations. If a migration broke data, restore the backup taken just before the deploy (step 1) and redeploy the previous release, then re-enter what was recorded since.
- **A bad setting** (fees, attendance rules, a regulation): change it back in the portal. Every change is in the activity log with its old values.
