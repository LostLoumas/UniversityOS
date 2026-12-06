# UniversityOS — Phase 0 technical audit

Branch audited: `feat/angolan-student-portal` at `a2b9b89` (3 December 2026).
Scope: schema and migrations, authentication and sessions, roles and permissions, the data-access layer (DAL), every workflow, fees, grading, notifications and audit, demo data, tests, production configuration.
No code was changed during this audit.

> **Status, 4 December 2026:** Phase 1 step 0 is done: S1 (production guard), S2 and S8 (sign-in and activation throttling), S3 (one answer for every sign-in failure) and T3 (CI). Step 1 is done: D1, D2 and D3 (payments ledger, migration `0005_payments_ledger`). While doing it, a further bug was found and fixed: the late-fee rules' "already paid" subquery compared `payments.invoice_id` with the payment's own id, so every invoice counted as unpaid; with partial payments this would have fined the full amount. Step 2 is done: permissions `pagamentos.registar`, `pagamentos.anular`, `facturas.anular` and `tesouraria.relatorios` (the fourth, for cancelling charges, was added to the plan's three because step 3 needs it). Step 3 is done: `src/lib/dal/finance.ts` (record, reverse, cancel, search, account, debtors, daily closing), plus a request key on payments (migration `0006`) against double submits. Partial payments are allowed and overpayments refused; a setting to forbid partial payments was not added. Step 4 is done: the `/tesouraria` screens (student search and account, record payment and print the receipt, reverse, cancel a charge, debtors with CSV, daily cash closing); the Tesouraria demo account is now on the sign-in page. Step 5 is done: public `/verificar` receipt check, limited to 20 unknown codes per address per 15 minutes; it also shows what was paid and the payer's first name and initials, beyond the plan's list, so a verifier can match the paper. Step 6 is done: the student's *Propinas* page says to pay at the Tesouraria (or bring the proof of a transfer, deposit or Multicaixa Express payment) quoting each charge's reference; the fee rules already used the derived status since step 1, and a test now runs them after real Tesouraria payments and cancellations. No Multicaixa or bank adapter was written: there are no credentials to switch one on, and Phase 1 excludes a gateway. Step 7 is done: Playwright (T2) runs every path T2 names (sign-in per role, registration with activation, publishing a pauta, recording a payment and printing the receipt) plus the public check, the student's view, a reversal and the cash closing, on a fresh database, locally and in CI; a walk-through on the resulting database found only wording slips, now fixed. Docente grade entry is not yet covered by a browser test.
>
> **Phase 2, 4 December 2026:** D6 is resolved by the attendance module (migration `0007_attendance_sessions`). The plan's `class_sessions` is `attendance_sessions` (offering, date, start and end, topic, linked timetable slot, draft or submitted, created/updated/submitted by, a version for concurrent edits), unique per lesson and per timetable slot and day. Records are keyed to a session, unique per student, with `recorded_by` and `updated_by`; *atraso* was added. Justifications are in `absence_justifications`, with who reviewed them, when and why; every change after submission is in `attendance_audit_log`. Existing records were attached to backfilled submitted sessions without changing any mark. The rest of this report is unchanged and describes the code as audited.

> **After Phase 2, 4 December 2026:** D5 is resolved: a unique index on turma, disciplina and semester (migration `0008_unique_offerings`, which stops with a list of any duplicates already there rather than merging them), and *Abrir disciplinas* inserts with `on conflict do nothing`, so a second click or a second person opens nothing twice. D8 is resolved: the document kinds live in one place (`src/lib/documents.ts`, with an indicative time per kind; a table was not needed yet), requests have the states *solicitado → em processamento → disponível → levantado* or *recusado*, each with who and when, and a refusal reason; one open request per kind (migration `0010_document_processing`, which first removes identical open duplicates, keeping the oldest); issued documents freeze their content and carry a verification code checked at `/verificar`. W4's Secretaria queue is the `/academico/documentos` screen; no emolumento charge is created when a document is issued. Also done: pautas exclude students below the attendance minimum (`grades.excluded_for_absence`, migration `0009`); staff screens for timetables and test and exam dates (`/academico/horarios`, migration `0011` adds frequência or exame to `exam_sessions`), with clash checks; and the docente grade-entry browser test that step 7 left out.

> **Phase 3, rest:** rooms are a table with seats (migration `0012_rooms_and_availability` turns the free-text room names into rooms, `0013` drops the text), a room too small for the turma is refused, docentes' weekly unavailable times block lessons (`lecturer_unavailability`), docentes have their own timetable at `/docente/horario`, and the turma's, student's and docente's timetables print. Then (migration `0014_room_details_and_invigilators`): rooms have a kind, building and responsible faculty, and staff limited to a faculty change that faculty's rooms; bookings outgrown by later enrolment are flagged; unavailable times can apply to one semester and are checked for tests too; tests have invigilators (`exam_invigilators`), checked for clashes and notified. Then (migrations `0015`, `0016`): rooms list their equipment; a docente can be away on a single date; invigilators may be Secretaria staff (`exam_invigilators.user_id`) and tests with too few for their students are flagged (setting *Estudantes por vigilante*); registering students who outgrow a room notifies the timetable's keepers.

> **After Phase 3, 4 December 2026:** W5 is resolved: every staff area has a bell with the unread count and a notifications page (`/docente/notificacoes`, `/academico/notificacoes`, `/tesouraria/notificacoes`, `/admin/notificacoes`), sharing the student's list. D4 is resolved by snapshotting the rules, as recommended, but at validation rather than at submission, since validation is where the final grades are recomputed: `grade_sheets.rules_snapshot` (migration `0017_frozen_pauta_rules`) is written on validation, cleared when the pauta is returned, and read for every validated or published pauta; pautas already validated were backfilled from their regulation as it stood then. The regulation page says changes reach only pautas not yet validated.

> **Hardening, 4 December 2026:** every finding still open is resolved, except the three the report says to keep: D10 (tenant ids in foreign keys), P3 (fee rules also run on page load, as a fallback to the daily task) and T4 (tests in a file share one database). P1 was already covered by S1, which refuses PGlite in production.
>
> - **S4:** `next.config.ts` sets a Content-Security-Policy (`default-src 'self'`, `frame-ancestors 'none'`, `object-src 'none'`, `form-action 'self'`; scripts and styles allow `'unsafe-inline'`, because Cache Components serves static shells that can't carry a per-request nonce), `X-Frame-Options: DENY`, `nosniff`, `Referrer-Policy`, HSTS and a `Permissions-Policy` on every route, and drops `X-Powered-By`. A browser test checks them.
> - **S5:** covered by S1. A real production portal can't start without `PUBLIC_URL`, so `siteOrigin()` only falls back to the request's host in development and on demonstration servers.
> - **S6/W7:** sessions record when they were last used (`sessions.last_seen_at`, migration `0018`), renewed at most every 5 minutes. A staff session ends after 8 idle hours, a student's after 72; the daily task purges expired and idle rows. Every staff area has an account page (`/…/conta`, from the name in the header), and students have the same section on *Perfil*. There a person changes their own password (current one required, wrong guesses throttled, not the BI or student number), which ends their other sessions, or signs out the other devices. Suspension and new access codes already deleted the person's sessions.
> - **S7:** triggers refuse `UPDATE`, `DELETE` and `TRUNCATE` on `audit_log` and `grade_audit_log` (migration `0019`). The one update allowed is the foreign key's own `SET NULL` of `actor_user_id` when a user is deleted. `attendance_audit_log` is left out: deleting a draft lesson removes its log with it.
> - **W6/D9:** the student's page in the Secretaria (`/academico/estudantes/[id]`) corrects the personal data, logged field by field with the student told. It also changes turma and regime: the disciplinas follow, and mid-semester the student's marks, attendance and exam admission go to the same disciplina of the new turma, with a reason kept in both pautas' history and sent to both docentes (`turmaChangePlan` in `src/lib/dal/student-records.ts`); a disciplina already validated stays with the old turma, and a submitted pauta on either side refuses the change. It suspends, reactivates, annuls or records the end of the course, with a reason, and renews the matrícula for the current academic year, with that year's charges from the fee plan. `students.status` is the life-cycle; `enrollments` holds one row per academic year, which is what "enrolled this year" means. Suspended, annulled and finished students get no fee reminders or late fees. The list has a *Por renovar* filter. A whole turma can be renewed at once (`/academico/estudantes/renovar`), each student with a year suggested from the disciplinas still owed against a limit set in *Definições*. A disciplina still owed can be taken with another turma that has it this year, and a student's tests or lessons at the same time are flagged (not refused) on the tests, the turmas, the student's page and the student's timetable (`src/lib/dal/clashes.ts`). A student below the attendance minimum can be admitted to the exam by the Secretaria, case by case, with a reason kept on record, and the admission revoked, while the época normal pauta is still being entered (`exam_admissions`, migration `0022`; `src/lib/dal/exam-admissions.ts`). Document requests carry the emolumento set per kind in *Definições*: the request creates the charge, the Tesouraria collects it, and the Secretaria issues only once it is paid or waived; refusing cancels an unpaid charge, and an annulment by the Secretaria's mistake makes the replacement free (migration `0023`). Students, docentes and the Secretaria see how many more lessons a student may miss by the end of the semester, counted from the weekly timetable up to the época normal exam, and the attendance warnings say it. The Secretaria keeps a lesson calendar of days without lessons (for the university or a faculty) and cancelled lessons, which docentes can also cancel with a reason the students are told; neither counts as a lesson to come nor is asked for a roll call (`teaching_breaks`, `lesson_cancellations`, migration `0024`; `src/lib/dal/calendar.ts`). Angola's national holidays and pontes are worked out for each academic year (`src/lib/holidays.ts`), and the Secretaria marks those it ticks at once, for the whole university. The administrator keeps up to three bank accounts of the university (IBANs checked by the Angolan form and the mod-97 check digits, in the settings, no migration); students see them under *Como pagar* with the reference to quote, and the Tesouraria sees them when recording a transfer (`src/lib/bank.ts`). No bank or Multicaixa integration was added: payments are still recorded by hand. The kinds of document students may ask for are now the university's (`document_types`, migration `0025`, which also moves the emolumentos out of the settings): the administrator adds, edits, reorders, retires or deletes them, and chooses what each says, one of the four standard texts or the university's own text with the student's data in fields; an issued document keeps the name and text it was issued with (`src/lib/dal/document-types.ts`). Students attach documents (PDF, JPEG or PNG, checked by their bytes) to absence justification requests, kept in the database (`justification_files`, migration `0026`) and opened only by the student and the Secretaria that decides, each opening logged. A disciplina of the plano curricular may require others of earlier semesters (`discipline_precedences`, migration `0032`; `src/lib/dal/precedences.ts`): renewing, changing turma and opening a turma's disciplinas leave out what a student can't take yet and say so, a disciplina owed without its precedence can't be chosen, and a student who fails a precedence while taking what requires it is flagged for the Secretaria, who decides. The Secretaria may waive a student's precedências for one disciplina, with a reason, and add a disciplina of the student's turma they were left out of once the precedence is met or waived (`precedence_waivers`, migration `0033`).
> - **W8:** a published época normal pauta offers the Secretaria to open the recurso, for everyone who failed or missed the exam, and the época especial, for the students it ticks among those not yet passing. Each is a pauta of its own through the same workflow, and its exam can be set as it opens, checked like any exam in Horários; the fees still owed follow it when it moves. Only the exam is entered; the continuous grade is the época normal's. The final follows the regulation's new *recurso* rule (`grading_schemes.resit_rule`, migration `0020`): the exam alone, by default, or weighted like the normal exam. Students and the docente are told. For a student, the latest published época is the result in force, in the order normal, recurso, especial. Each admission to the época especial carries its reason and a note (`especial_admissions`, migration `0027`), seen by the Secretaria and in the activity log but not by the docente, and more students can be admitted, or taken off with a reason before their exam is entered (migration `0028`), until the docente submits the pauta. When the university charges a taxa de recurso (`recurso_fees`, migration `0029`), each student admitted to a recurso is charged it on opening and may withdraw before the exam, which cancels the unpaid fee; the Secretaria may record a withdrawal with a reason and readmit a student. The época especial has a fee of its own, a course's fee plan may set its own amounts, and the administrator may require payment before the exam is entered (migration `0030`). The Secretaria may exempt a student from these fees on their record, or waive one unpaid charge on a pauta, each with a reason (migration `0031`).
> - **W9:** *Regulamentos* lists the general regulation and any others. A new one starts from the general rules, and each says which courses and disciplinas follow it (a disciplina's own beats its course's). One that a pauta has used can't be deleted.
> - **P2:** the users and students lists page 50 at a time with a total, keeping search and filter. A typed page past the end goes to the last one.
> - **P4:** no action revalidates the whole site any more. Settings refresh every portal and `/verificar`; structure every portal; regulations the academic, docente and student portals (`src/lib/revalidate.ts`).
> - **P5:** `/api/saude` answers 200 or 503 (database reachable and fully migrated). `onRequestError` logs every server error as one JSON line, without headers, cookies or query string, and can forward it to `ERROR_REPORT_URL`. Backup, restore and rollback are in [docs/operations.md](../operations.md).
> - **P6:** `npm run db:migrate` (`scripts/migrate.mjs`) applies migrations as a deploy step. On PostgreSQL in production the app no longer migrates on start: it checks the database has the newest migration and refuses to start otherwise, unless `MIGRATE_ON_START=true`. The embedded database still migrates itself.

## How to read this report

Issues are grouped by area and ordered by priority within the report:

| Priority | Meaning |
|---|---|
| **P0** | Must be fixed before any real student or payment data goes into the system. |
| **P1** | Blocks or shapes Phase 1 (Tesouraria). Do it as part of Phase 1. |
| **P2** | Needed before the first production release, but not blocking Phase 1. |
| **P3** | Later phases or hardening. |

Each issue lists: file and route, current behaviour, required behaviour, database changes, backend changes, frontend changes and tests.

---

## 1. Summary

### What works end to end (real data, real writes, permission-checked)

| Area | What it does | Where |
|---|---|---|
| Sign-in and sessions | scrypt password hashes, session tokens stored hashed, httpOnly + SameSite=Lax cookie (Secure in production), 7-day expiry, suspended accounts refused | `src/lib/auth.ts`, `src/app/actions/auth.ts`, `/entrar` |
| Account activation | Hashed one-time codes, 72-hour expiry, locked after 5 wrong attempts, codes never in URLs | `src/lib/dal/registration.ts`, `/ativar` |
| Student registration | One-by-one form and CSV import, student numbers, matrícula + first fee invoices, printable activation slips | `/academico/estudantes/*`, `src/lib/dal/registration.ts` |
| Grade workflow | Lecturer enters → submits → validates/returns → publishes; every change in `grade_audit_log`; zod-validated entries | `/docente/*`, `/academico/pautas/*`, `src/lib/dal/grade-workflow.ts` |
| University regulation | Editing weights, minimums, rounding | `/academico/regulamento` |
| Administração | Users, roles, extra grants, faculty/course scope, suspension, permissions overview, institution settings, structure (faculties → courses → curriculum → turmas → offerings → lecturer assignment), activity log | `/admin/*`, `src/lib/dal/admin.ts`, `src/lib/dal/structure.ts` |
| Fee rules | Payment reminders and late fees; idempotent and safe under concurrency; triggered on student page load and by `/api/tarefas/propinas` (Bearer `CRON_SECRET`, constant-time compare) | `src/lib/dal/fees.ts` |
| Student portal (read) | Dashboard, grades, published pautas (own list only, honouring the visibility setting), fees, receipts (own only), notifications, document requests | `/estudante/*`, `src/lib/dal/student.ts` |

Every server action re-checks `requirePermission`/`requireRole` on the server; the DAL filters every query by `tenantId`; scoped staff are filtered by `courseInScope`.

### What only *displays* data (no management behind it)

| Screen | What it shows | What is missing |
|---|---|---|
| `/estudante/propinas` | Invoices, paid amounts, receipts, "Pague por Multicaixa Express ou por referência" | No way for anyone to record a payment. Receipts and payments exist only from the seed. |
| `/estudante/presencas` (attendance) | Attendance percentages | No screen to take attendance. All records come from the seed. |
| `/estudante/horario` and exam calendar | Timetable and exam sessions | No screen to create or edit timetable entries or exam sessions. |
| `/estudante/documentos` | Requests and their status | Students can request; no staff screen processes, issues or marks a document collected. |
| Staff notifications | Rows are written (pauta submitted/returned, lecturer assigned) | Docente, Área Académica and Administração have no notifications screen. |
| `/estudante/perfil` | "Dirija-se à secretaria" to change details | The Secretaria has no screen to edit a student after registration. |

### Top five issues

1. **S1 (P0)**: a production deployment without `DATABASE_URL` silently runs on the demo database, and `/entrar` publishes the demo administrator's password.
2. **D1 (P1, Phase 1 blocker)**: an invoice's `status` and its payments are two separate sources of truth, and nothing keeps them in step.
3. **W1 (P1)**: no Tesouraria workflow: payments, receipts and debts cannot be managed.
4. **D4 (P1)**: editing the regulation changes the rules of already-published pautas, because pautas point to a mutable scheme.
5. **S2/S3 (P0)**: sign-in has no throttling and reveals which emails exist.

---

## 2. Security

### S1 — Production can fall back to the demo database and show demo credentials · **P0**

- **File / route:** `src/db/index.ts:22–45`, `src/app/entrar/page.tsx:6,29`, route `/entrar`.
- **Current behaviour:** without `DATABASE_URL` the app uses local PGlite and seeds the demo university unless `SEED_DEMO=false`. `/entrar` sets `showDemo = DATABASE_URL === undefined || DEMO_MODE === "true"` and sends every demo account *with the shared demo password* to the browser, including the Administração account. One missing environment variable in production exposes full admin access.
- **Required behaviour:** in `NODE_ENV=production`, refuse to start without `DATABASE_URL`; never seed demo data in production unless an explicit `ALLOW_DEMO_IN_PRODUCTION=true` is set for a demo server; never send passwords to the client in production.
- **Database:** none.
- **Backend:** a single `assertProductionConfig()` run at startup (from `getDb()`) that throws on missing `DATABASE_URL`, `PUBLIC_URL` (see S5) and `CRON_SECRET` if the fee task is used. `showDemo` becomes `NODE_ENV !== "production" || ALLOW_DEMO_IN_PRODUCTION === "true"`.
- **Frontend:** none beyond the condition.
- **Tests:** unit test for `assertProductionConfig` (each missing variable throws); test that the sign-in page props contain no password when production flags are set.

### S2 — No sign-in throttling or lockout · **P0**

- **File / route:** `src/app/actions/auth.ts` (`loginAction`), route `/entrar`.
- **Current behaviour:** unlimited password attempts. Each failure writes an `auth.falha` row to `audit_log`, so an attacker can also flood the activity log.
- **Required behaviour:** limit failures per account and per IP (e.g. 5 per account per 15 minutes, then a cool-down); log a single summarised row per burst rather than one per attempt.
- **Database:** `login_attempts (id, tenant_id, identifier_hash, ip_hash, created_at)` with an index on `(identifier_hash, created_at)`; or a counter on `users` (`failed_logins`, `locked_until`). The table form also covers S8.
- **Backend:** `checkRateLimit(kind, key)` / `recordFailure` helpers in `src/lib/dal/rate-limit.ts`, used by `loginAction` and `activateAction`; periodic purge of old rows (add to the existing task route).
- **Frontend:** a clear "Demasiadas tentativas. Tente novamente dentro de N minutos." message.
- **Tests:** sixth failed attempt is refused even with the right password; counter resets after the window; a different account is unaffected.

### S3 — Account enumeration on sign-in · **P0**

- **File / route:** `src/app/actions/auth.ts:31–35`.
- **Current behaviour:** an unactivated account gets a distinct message ("Esta conta ainda não foi activada…"); unknown emails return without running scrypt, so timing also reveals which emails exist.
- **Required behaviour:** the same generic error for unknown email, wrong password and unactivated account (the activation hint can be shown only after a correct password, or on the `/ativar` page); always run one scrypt verification against a dummy hash.
- **Database:** none.
- **Backend:** reorder `loginAction`: verify password (or a dummy hash) first, then branch.
- **Frontend:** message wording only.
- **Tests:** unknown email, wrong password and unactivated account return identical errors.

### S4 — No security headers · **P2**

- **File / route:** `next.config.ts` (no `headers()`), no `proxy.ts`.
- **Current behaviour:** no Content-Security-Policy, `frame-ancestors`, `Strict-Transport-Security`, `Referrer-Policy`, `X-Content-Type-Options`.
- **Required behaviour:** set these for every route; `frame-ancestors 'none'` protects the payment and grading screens from clickjacking.
- **Database / frontend:** none.
- **Backend:** `headers()` in `next.config.ts` (read `node_modules/next/dist/docs/` for the current API before writing it).
- **Tests:** an e2e or route test asserting the headers are present.

### S5 — Printed slips can carry a forged host · **P2**

- **File / route:** `src/lib/origin.ts:5–10`, used on activation slips (`/academico/estudantes/.../ficha`).
- **Current behaviour:** without `PUBLIC_URL`, the printed address comes from `X-Forwarded-Host`/`Host`, which a client can set.
- **Required behaviour:** `PUBLIC_URL` required in production (S1's startup check); headers only used in development.
- **Database / frontend:** none. **Backend:** guard in `siteOrigin()`. **Tests:** production mode ignores the header.

### S6 — Session lifecycle gaps · **P2**

- **File / route:** `src/lib/auth.ts`, `sessions` table (`src/db/schema.ts:758`).
- **Current behaviour:** fixed 7-day sessions; no idle timeout; expired rows are never deleted; users cannot change their own password or sign out other devices; suspending a user does block them (checked in `getViewer`) but leaves sessions in the table.
- **Required behaviour:** idle timeout (e.g. 8 hours for staff, sliding renewal); purge expired sessions; "Alterar palavra-passe" for every role (which also ends other sessions); suspension and password reset delete the user's sessions.
- **Database:** `sessions.last_seen_at`.
- **Backend:** renewal in `getViewer` (throttled to one write per few minutes), purge in the task route, `changeOwnPassword`.
- **Frontend:** account page in each area.
- **Tests:** expired and idle sessions refused; password change ends other sessions.

### S7 — The activity log can be edited by the database user · **P3**

- **File / route:** `audit_log` (`src/db/schema.ts:773`), `grade_audit_log`.
- **Current behaviour:** append-only only by convention; nothing in the app updates or deletes rows, but the database permits it.
- **Required behaviour:** in PostgreSQL, a trigger that rejects `UPDATE`/`DELETE` on both audit tables (or revoke those rights from the app role). Important once payments are logged there.
- **Database:** migration with the trigger. **Backend / frontend:** none. **Tests:** an update on `audit_log` fails.

### S8 — Activation has no per-IP throttling · **P2**

- **File / route:** `/ativar`, `activateAction`.
- **Current behaviour:** 5 attempts per code, then locked; but an attacker can try many student numbers.
- **Required behaviour:** the S2 rate limiter keyed on IP for `/ativar`.
- **Database / backend / tests:** shared with S2.

---

## 3. Data integrity

### D1 — Invoice status and payments are two sources of truth · **P1 (Phase 1 blocker)**

- **File / route:** `invoices.status` and `payments` (`src/db/schema.ts:607–655`); `src/lib/dal/fees.ts:47` filters on `status`; `getFinance` in `src/lib/dal/student.ts` computes paid amounts from the sum of payments; `/estudante/propinas`.
- **Current behaviour:** no code ever changes `invoices.status`. The seed sets it to match the seeded payments. As soon as anyone records a payment, the fee rules (which read `status`) and the student page (which reads the payments) will disagree: a paid student could get a late fee.
- **Required behaviour:** one rule: an invoice's status is derived from its non-reversed payments (`pendente` → `parcial` → `paga`), and is written in the **same transaction** as the payment or reversal. `anulada` is the only status set by hand, and only through a logged action. The roadmap's rule applies: never `paga` without a payment record.
- **Database:** check that `paga` invoices have payments covering the amount (enforced in the DAL; a deferred constraint trigger is optional); a backfill migration that recomputes status for every invoice.
- **Backend:** `recomputeInvoiceStatus(tx, invoiceId)` called only from `recordPayment`, `reversePayment` and `cancelInvoice`; `fees.ts` keeps filtering on `status`, which is now trustworthy.
- **Frontend:** none directly.
- **Tests:** full, partial and over-payment; reversal returns the status; fee rules skip an invoice paid on the due date; concurrent payments on one invoice.

### D2 — Invoice references are not unique · **P1**

- **File / route:** `invoices.reference` (`schema.ts:618`), generated as `P{yyyymm}{studentNumber}`, `M…`, `MT…` in `registration.ts` and `fees.ts`.
- **Current behaviour:** no constraint. A reference is what a cashier or bank statement will match a payment to; a duplicate makes that ambiguous.
- **Required behaviour:** unique per tenant.
- **Database:** `uniqueIndex(tenant_id, reference)` after checking existing data for duplicates.
- **Backend:** generation already deterministic; handle the conflict explicitly. **Frontend:** none.
- **Tests:** a second invoice with the same reference is rejected.

### D3 — Payments cannot be attributed, reversed or verified · **P1**

- **File / route:** `payments` (`schema.ts:634`), `paymentMethod` enum (`schema.ts:104`).
- **Current behaviour:** a payment has amount, method, optional transaction reference and receipt number (unique per tenant, good). It does not record who registered it, cannot be reversed without deleting it, has no verification code for the receipt, and receipt numbers only come from the seed (no generator). The method list has no bank deposit (*depósito bancário*).
- **Required behaviour:** each payment records `recorded_by`, `recorded_at`, `status` (`valida`/`anulada`), `reversed_by`, `reversed_at`, `reversal_reason`; a receipt number from a per-tenant, per-year counter (`REC-2026-000123`); a random `verification_code` printed on the receipt; unique `(tenant_id, method, transaction_ref)` where a reference exists, so the same bank transfer is not entered twice.
- **Database:** new columns; `receipt_counters (tenant_id, year, last_value)`; `depósito` in the enum; partial unique index on `transaction_ref`; backfill `recorded_by` for seeded rows (system user or null + flag).
- **Backend:** covered by the Phase 1 `finance.ts` DAL.
- **Frontend:** receipt shows verification code; student page shows reversed payments struck through.
- **Tests:** receipt numbers have no gaps or duplicates under concurrent payments; duplicate transfer reference refused; reversal keeps the original row.

### D4 — Editing the regulation rewrites the rules of past pautas · **P1**

- **File / route:** `src/app/actions/regulation.ts:33–60` updates the `grading_schemes` row in place; `grade_sheets.grading_scheme_id` points at it; `getSheetDetail`/`getPublishedPauta` call `resolveScheme` (`src/lib/dal/rules.ts:28`) at read time; route `/academico/regulamento`.
- **Current behaviour:** after a change of weights, every published pauta displays (and recomputes) final grades with the new rules. A published result can change without anyone touching it.
- **Required behaviour:** a pauta keeps the rules it was published under. Either version the scheme (edits create a new row; the old row is frozen once used) or snapshot `rules` as JSON onto the grade sheet at submission/publication.
- **Database:** `grade_sheets.rules_snapshot jsonb` (simplest), backfilled from the current scheme for published sheets.
- **Backend:** write the snapshot on submit (refresh on return/resubmit); read the snapshot for any sheet past `rascunho`.
- **Frontend:** regulation page warns that changes affect only pautas not yet submitted.
- **Tests:** change the regulation after publishing; the published final grades are unchanged.

### D5 — Offerings can be created twice · **P2**

- **File / route:** `offerings` (`schema.ts:433`); `generateOfferings` (`src/lib/dal/structure.ts:495`) checks then inserts; route `/admin/estrutura/turmas/[id]`.
- **Current behaviour:** a double click on "Abrir disciplinas do plano" can create duplicate offerings for the same turma, discipline and semester.
- **Required behaviour:** unique `(class_group_id, discipline_id, semester_id)`; insert with `onConflictDoNothing`.
- **Database:** unique index (check data first). **Backend:** conflict handling. **Tests:** two concurrent calls create one set.

### D6 — Attendance records lack integrity · **P2 (Phase 2)**

- **File / route:** `attendance_records` (`schema.ts:587`), enum `presente/falta/justificada`.
- **Current behaviour:** no unique `(offering, student, date)`, no `recorded_by`, no class-session entity, no *atraso*.
- **Required behaviour:** a `class_sessions` table (offering, date, start, topic, recorded_by); records keyed to a session, unique per student; justifications with who approved them.
- **Database / backend / frontend / tests:** part of the attendance phase.

### D7 — Rooms are free text · **P3 (timetable phase)**

- **File / route:** `schedule_entries`, `exam_sessions`.
- **Current behaviour:** the room is a string; nothing stops two classes in one room at one time.
- **Required behaviour:** `rooms` table; conflict checks for room, lecturer and turma.

### D8 — Document requests lack a processing model · **P2 (documents phase)**

- **File / route:** `academic_documents` (`schema.ts:679`); kinds hard-coded in three places (schema type, zod enum in `src/app/actions/student.ts`, the page).
- **Current behaviour:** students can request; duplicates are allowed; there is no reason, `processed_by`, `issued_at`, `collected_at` or verification code.
- **Required behaviour:** a document-type list in one place (ideally a table with fee and processing time); processing states with actor and timestamps; verification code on issued documents.

### D9 — Student status and enrolments overlap; no annual renewal · **P2**

- **File / route:** `students.status`, `enrollments.status` (`schema.ts` ~370–420); enrolments are only written in `registerStudents`.
- **Current behaviour:** two status fields describe the same thing; `students.status` never changes after registration; there is no renewal (*renovação de matrícula*), so in year two a student has no enrolment and no fee invoices.
- **Required behaviour:** the enrolment for the academic year is the truth for "enrolled this year"; `students.status` is the life-cycle (activo, suspenso, anulado, concluído). A renewal action creates next year's enrolment and invoices from the fee plan.
- **Database:** document the meaning of each; possibly `enrollments.unique(student_id, academic_year_id)`.
- **Backend:** renewal action; status-change actions with audit.
- **Frontend:** Secretaria student page actions.
- **Tests:** renewal creates exactly one enrolment and the year's invoices.

### D10 — Cross-tenant references are enforced only in code · **P3**

- **Current behaviour:** foreign keys don't include `tenant_id`, so the database would accept a row pointing at another tenant's record. The DAL always filters, and there is one university per deployment, so the practical risk is low.
- **Required behaviour:** keep as is for single-tenant deployments; revisit only if one deployment ever hosts several institutions.

---

## 4. Missing workflows (screens without management)

### W1 — Tesouraria: payments, receipts and debts · **P1** — this is Phase 1

- **File / route:** there is no `/tesouraria` area; the finance role lands on fee plans (`/academico/propinas`); `/estudante/propinas` shows "Pague por Multicaixa Express ou por referência" (`src/app/estudante/propinas/page.tsx:26`).
- **Current behaviour:** no staff screen can record, reverse or look up a payment; receipts are seed data.
- **Required behaviour:** see the Phase 1 plan in section 8.

### W2 — Taking attendance · **P2**
Lecturer screen per offering and date; see D6.

### W3 — Timetable and exam scheduling · **P3**
Staff editor for `schedule_entries`/`exam_sessions`; see D7.

### W4 — Processing document requests · **P2**
Secretaria queue: accept, reject with reason, issue (PDF with verification code), mark collected; fee invoice when the document type has a fee. See D8.

### W5 — Staff cannot see their notifications · **P2 (quick win)**

- **File / route:** notifications are written by `grade-workflow.ts` and `structure.ts`; only `/estudante/notificacoes` reads them.
- **Required behaviour:** a bell with unread count in `StaffShell` (`src/components/staff-shell.tsx`) and a `/notificacoes` page shared by all staff areas.
- **Database:** none. **Backend:** reuse the student notification queries with the viewer's user id. **Tests:** a returned pauta appears in the lecturer's list.

### W6 — Student records cannot be corrected after registration · **P2**

- **Current behaviour:** no editing of personal or academic data; no turma change; no suspension or annulment of a matrícula. `/estudante/perfil` tells students to go to the Secretaria, which has no screen for it.
- **Required behaviour:** Secretaria edit form (scope-aware, logged field by field), turma change, status changes (D9).

### W7 — Staff profile and own password · **P2**
Covered with S6.

### W8 — Recurso and época especial pautas are never created · **P3**
The `grade_sheets` model has the kinds; no action creates them, and eligibility rules (who may sit recurso) are not encoded.

### W9 — No editor for course- or discipline-level regulations · **P3**
`resolveScheme` already supports discipline → course → default; only the default is editable.

---

## 5. Tests

### T1 — Tests cover the DAL only · **P1**

- **Current state:** Vitest with in-memory PGlite; 60 tests in 7 files, all passing (`npm test`). They cover registration, activation, grade workflow, admin, scope and fee rules.
- **Missing:** sign-in (wrong password, suspended, expired session, logout); student data isolation (student A cannot read student B's receipt, pauta, or document); server actions' permission checks; the cron route's authentication.
- **Required:** an auth test file and an isolation test file before Phase 1 merges; every new finance DAL function tested for permission, tenant and scope.

### T2 — No browser (end-to-end) tests · **P2**
Add Playwright for the critical paths: sign in per role, register a student, publish a pauta, record a payment and print the receipt.

### T3 — No CI · **P1**
There is no `.github/` folder. Add a workflow running `npm ci`, `npm run lint`, `npx tsc --noEmit`, `npm test` and `next build` on every pull request, so "no regressions" is checked rather than hoped for.

### T4 — Tests depend on order · **P3**
Tests in one file share one seeded database and build on each other's changes. Acceptable now; prefer fresh databases (or transactions rolled back) per `describe` as the suite grows.

---

## 6. Performance and deployment

| # | Priority | Issue | Where | Required |
|---|---|---|---|---|
| P1 | P2 | PGlite is single-process; fine for demos, not for production | `src/db/index.ts` | PostgreSQL in production (S1 enforces it) |
| P2 | P2 | Lists are capped with no paging: users 300 (`admin.ts:112`), students 200 (`registration.ts:635`) | `/admin/utilizadores`, `/academico/estudantes` | Search plus cursor paging, like the activity log already does |
| P3 | P3 | Fee rules run on every student page load (cheap, but a write path on a read) | `src/app/estudante/layout.tsx`, `getFinance` | Keep as a fallback; rely on the scheduled task in production |
| P4 | P3 | Broad `revalidatePath("/", "layout")` after some actions | `src/app/actions/*` (3 places) | Narrow to the affected routes |
| P5 | P2 | No error monitoring, health check, backup or rollback guide | — | `/api/saude` health route; documented backup/restore; error reporting adapter |
| P6 | P2 | Migrations run on the first request; several instances could race | `src/db/index.ts` | Run `drizzle-kit migrate` as a deploy step; the app only checks the version |

---

## 7. Consistency notes (low priority)

- The roles shown on the sign-in page and in the README must match the seed (the README was corrected; keep them in step when Tesouraria gets its own demo account).
- Document kinds are listed in three places (D8).
- Money is stored as integer cents (`amount_cents`, `bigint`) everywhere: good; keep it that way in Phase 1 and format only in the UI.
- Dates for due dates are `date` (no time zone), timestamps are `timestamptz`: good; fee rules compare in Africa/Luanda local dates, which Phase 1 should reuse.

---

## 8. Recommended Phase 1 (Tesouraria) sequence

Order chosen so each step can be released and checked on its own, and no step lets data drift.

**Step 0: production guards (before any real data).**
S1, S2, S3, and T3 (CI). Small, independent, and they protect everything that follows.

**Step 1: financial schema groundwork.** One migration, no UI.
- Payment columns from D3 (`recorded_by`, `status`, reversal fields, `verification_code`), `depósito` method, `receipt_counters`.
- Unique invoice reference (D2) and unique transaction reference.
- Backfill: recompute every invoice's status from its payments (D1); assign verification codes to seeded receipts.
- Tests: migration on a copy of the demo database; status after backfill matches `getFinance`.

**Step 2: permissions in the existing system.**
Add `pagamentos.registar`, `pagamentos.anular`, `tesouraria.relatorios` to `src/lib/permissions.ts`; finance role defaults; mark them scopable so a faculty treasurer only sees their students; they appear automatically on the Administração permissions screens.

**Step 3: `src/lib/dal/finance.ts`.**
- `recordPayment(viewer, {invoiceId, amount, method, transactionRef, paidAt})` in one transaction: lock the invoice row (`SELECT … FOR UPDATE`), check it is open and the amount does not exceed the balance (unless a "permitir pagamento parcial" setting allows partials), take the next receipt number, insert the payment, recompute status, write `audit_log`, notify the student.
- `reversePayment(viewer, paymentId, reason)`: never deletes; marks reversed, recomputes status, logs.
- `cancelInvoice(viewer, invoiceId, reason)`: only when no valid payments.
- Read functions: student search, open charges, payment history, debtors list, daily cash summary by method and by cashier.
- Tests for each: permission, tenant, scope, concurrency (two cashiers paying the same invoice), totals.

**Step 4: `/tesouraria` screens.**
Search a student → open charges → record payment → printable receipt (with verification code) → history with reversal; debtors; daily closing (*fecho de caixa*) per cashier; simple reports with CSV export.

**Step 5: receipt verification.**
Public `/verificar/[code]` showing only receipt number, date, amount and institution (no personal data beyond what the receipt itself shows), with S2's rate limiter.

**Step 6: connect fee rules and the student page.**
Point reminders and late fees at the now-reliable status; replace "Pague por Multicaixa Express ou por referência" with what is true (pay at the Tesouraria with the reference shown). Multicaixa/bank integrations stay as adapters, switched on only with real credentials.

**Step 7: end-to-end check.**
Playwright run of the full path (T2) and a manual walk-through on a fresh database before merging.

What *not* to do in Phase 1: no online payment gateway, no change to the tenant model, no redesign of existing screens beyond the Tesouraria entry point.
