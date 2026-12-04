# UniversityOS

Academic platform for Angolan universities. Students follow their grades, timetable, attendance, fees and documents; docentes enter grades and take the roll; the Secretaria Académica registers students and validates and publishes pautas; the Tesouraria records payments and issues receipts that anyone can check online; the administration manages staff, permissions, the academic structure and university settings.

Everything is in Portuguese (Angola): amounts in Kwanza (Kz), dates as DD/MM/YYYY in Luanda time, phone numbers as +244, BI and NIF formats checked.

## What we have so far

**Status, December 2026.** The base portal is done, and so is Phase 1 of the roadmap, the Tesouraria: a real payments ledger, the cashier's screens, numbered receipts with a public check, and payment instructions for students that match how the Tesouraria works. Phase 2, attendance, is done too: docentes take the roll lesson by lesson, students see their attendance and ask for absences to be justified, and the Secretaria follows who is near the limit. Sign-in for every role, student registration and activation, publishing a pauta, the whole Tesouraria path and the lecturer's roll call are covered by browser tests, on top of 164 unit and integration tests; CI runs both on every pull request.

| Area | Who uses it | What works | Where |
|---|---|---|---|
| Student portal | Estudante | Current-semester grades, all published grades and pautas, timetable and exam dates, attendance, fees with receipts and how to pay them, notifications, document requests, printable histórico académico, personal data | `/estudante` |
| Grade entry | Docente | Enter avaliação contínua and exam grades for assigned disciplinas, submit the pauta, see what was returned and why | `/docente` |
| Roll call | Docente | Open a lesson of an assigned disciplina, mark each student present, late, absent or justified, save as a draft and submit; correct within a set number of days, with a reason; history per disciplina and turma | `/docente/presencas` |
| Attendance follow-up | Secretaria Académica | Attendance per student and disciplina with filters by faculty, course, turma and disciplina; who is near or below the minimum; CSV export; justification requests; corrections after the docente's deadline | `/academico/presencas` |
| Pauta review | Secretaria Académica | Validate, return with a reason, or publish submitted pautas; every change is audited | `/academico` |
| Grading regulation | Secretaria Académica | Scale, pass mark, weights, exam admission and exemption rules, rounding, with live preview | `/academico/regulamento` |
| Student registration | Secretaria Académica | Register one student or import a CSV spreadsheet; automatic student number, institutional email, turma enrolment and fees; printable registration slip with activation code | `/academico/estudantes` |
| Account activation | Students and staff | First access with the code from the slip, BI and student number or email; the person chooses their own password | `/ativar` |
| Tesouraria | Tesouraria | Find a student, record a payment against a charge and print the numbered receipt; reverse a payment or cancel a charge with a reason; debtors list with a CSV download; daily cash closing by method and by cashier | `/tesouraria` |
| Receipt check | Anyone, no sign-in | Type the code printed on a receipt to see whether it is genuine and still valid: university, receipt number, date, amount, what was paid and the payer's first name and initials | `/verificar` |
| Fee plans | Secretaria, Tesouraria | Matrícula and monthly propina per course and academic year | `/academico/propinas` |
| Payment reminders and late fees | Automatic | Notice N days before each due date; one late fee per late propina, from a start date; both follow what the Tesouraria records | Student portal, `/api/tarefas/propinas` |
| Staff accounts | Administrador | Create docentes, Secretaria, Tesouraria and administrators; change role; reissue access; suspend and reactivate | `/admin/utilizadores` |
| Permissions and scope | Administrador | Fixed permissions per role, extra permissions per person, and limiting a person to one faculty or course | `/admin/permissoes`, each person's page |
| Academic structure | Administrador | Faculties, departments, courses, curriculum, academic calendar, turmas, opening disciplinas and assigning docentes | `/admin/estrutura` |
| University settings | Administrador | Identification, contacts, email domain, pauta visibility, payment reminders and late fees, attendance rules | `/admin/definicoes` |
| Activity log | Administrador | Sign-ins, failed attempts (the first of a burst and the lock), account and permission changes, registrations, every pauta step, payments, reversals and cancelled charges, submitted and corrected lessons and justification decisions, structure and settings changes | `/admin/actividade` |
| Sign-in protection | Everyone | One answer for unknown email, wrong password and unactivated account; an account is locked for 15 minutes after 5 wrong passwords, an address after 20; activation limited to 10 wrong attempts per address | `/entrar`, `/ativar` |

Built in this order (`git log --oneline`): student portal and grade workflow → student registration and activation → Administração area → faculty/course scope, reminders and late fees → *Phase 1:* production guards, sign-in throttling and CI → payments ledger → Tesouraria permissions → Tesouraria operations → Tesouraria screens, public receipt check, student payment instructions and browser tests → *Phase 2:* attendance.

The technical audit that planned Phase 1, with a status line for each step and the findings still open for later phases, is in [docs/audit/phase-0-technical-audit.md](docs/audit/phase-0-technical-audit.md).

## Not built yet

These parts of the student portal show data from the demo seed, but no staff screen creates or updates it yet:

- **Timetable and exam dates**: no screen to create the horário or schedule frequências and exames.
- **Document requests**: students can request a document, but no Secretaria screen processes the request or marks it ready.

Payments, as far as Phase 1 goes:

- **No Multicaixa, bank or TPA integration**: the Tesouraria records every payment by hand, so nothing arrives on its own. Students pay at the Tesouraria or bring the proof of a transfer, and the portal tells them so.
- **No bank details** for the university are stored, so the student page sends students to the Tesouraria for them.
- **Partial payments** are always accepted (overpayments never); there is no setting to forbid them.
- **Reports**: the debtors list and the daily cash closing only; nothing monthly or per course yet.
- **Concurrency** (two cashiers, one balance; receipt numbering) is tested on the embedded database, not yet on a production PostgreSQL server.

Attendance, as far as Phase 2 goes:

- **Justification documents** are handed in at the Secretaria; the portal takes the student's explanation, not an upload.
- **No QR or self check-in**: the docente takes the roll.
- **Planned lessons are not counted in advance**: the percentage is over the lessons submitted so far, so a student's figure moves as the semester goes on, and nobody is told "you can still miss N lessons".
- **Exam admission is not blocked automatically**: being below the minimum is shown and warned about, but pautas don't yet mark the student as excluded.
- **No lesson calendar beyond the timetable**: holidays and cancelled lessons aren't recorded; a lesson that didn't happen simply has no roll call.
- **Notes on a mark** (observações) are typed on wide screens only; on a phone the roll call shows the four marks.
- **Concurrency** (two people editing one lesson) is tested on the embedded database, not yet on a production PostgreSQL server.

Also not built:

- **Recurso and especial pautas**: the database supports them, but opening a turma's disciplinas creates only the época normal pauta.
- **Grading rules per course or disciplina**: the engine supports them, but only the university-wide regulation has an editor.
- **Email and SMS**: notifications appear only inside the portal.
- **Self-service password reset**: a forgotten password is reset by the Secretaria (students) or the administrator (staff) issuing a new code.
- **Several universities in one deployment**: the data is ready for it (see *Multi-university readiness*), but each deployment serves one.
- **A browser test for grade entry**: a docente entering grades is covered by the integration tests only.

## Try it

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no `DATABASE_URL`, the app runs an embedded PostgreSQL (PGlite) in `.data/pglite`, applies migrations, and seeds a fictional university, *Universidade Palanca*, on first start. New migrations are applied while `next dev` is running, without a restart.

The sign-in page has one-click demo accounts:

| Account | Email | Lands on |
|---|---|---|
| Estudante | `estudante@unipalanca.test` | `/estudante` |
| Docente | `docente@unipalanca.test` | `/docente` |
| Área Académica | `academico@unipalanca.test` | `/academico` |
| Tesouraria | `tesouraria@unipalanca.test` | `/tesouraria` |
| Administração | `admin@unipalanca.test` | `/admin` |

The demo Tesouraria account is the head of the Tesouraria: besides recording payments, it may reverse payments and cancel charges. All demo accounts share the password in `src/db/demo-accounts.ts` (`DEMO_PASSWORD`).

To start again from fresh demo data, stop the dev server and run `npm run db:reset`; this deletes everything in `.data/pglite`. A database created before a feature existed gets its new tables and columns automatically, and the demo administrator is added automatically. Demo content added later (fee plans, first-year turmas, the payment reminder and late-fee settings) only arrives with a reset.

### A quick tour to check everything

1. **Docente**: open a pauta in *Por lançar*, enter the missing grades, change an existing grade (a reason is required), and submit. Then in *Presenças*, open *Matemática Discreta*, open the folha of a timetabled lesson without one, mark one student *F* and the rest with *Marcar os restantes como presentes*, save the draft and submit. Open it again and change a mark: a reason is asked for, and the change shows in the lesson's history.
2. **Área Académica**: the pauta appears in *Por validar*. Return it with a reason, or validate and then publish it.
3. **Estudante**: published grades appear in *Notas* and *Pautas*. *Presenças* shows the percentage per disciplina (Sistemas Operativos is below the minimum, with a warning in *Notificações*); open a disciplina to see each lesson and ask for an absence to be justified. In *Propinas*, a propina that is past its due date has a separate late fee, and one due within 10 days produces a reminder in *Notificações*. This needs fresh demo data, and which months are affected depends on today's date.
4. **Tesouraria**: search for *Edvânia*, record a payment on her overdue propina and print the receipt; reverse it from the receipt page and see the charge reopen; cancel a future propina with a reason. Then check *Fecho de caixa* (the reversed receipt is listed but not counted) and *Dívidas* with its CSV. Type a receipt's verification code at `/verificar` without signing in, before and after the reversal. Sign in as the student to see the receipt, the notifications and *Como pagar* under *Propinas*.
5. **Área Académica → Presenças**: filter by disciplina or *Em risco*, export the CSV, and decide the justification requests (one is waiting in the demo data); accepting turns the falta into a justified absence for the student.
6. **Área Académica → Estudantes**: register a student, print the slip, then sign out and activate the account at `/ativar` with the code. Try *Importar* with the downloadable template.
7. **Administração**:
   - create a staff account, then give a docente the extra permission to validate pautas;
   - limit the Secretaria to *Faculdade de Ciências Económicas e Gestão*, then sign in as Área Académica: no pautas or students appear, and *Regulamento* is gone;
   - suspend an account and try to sign in with it;
   - in *Estrutura*, create a turma, open its disciplinas, and assign docentes;
   - check that each of these steps appears in *Actividade*.

## Configuration

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | PostgreSQL for production. Without it, the embedded PGlite database is used. |
| `PGLITE_DIR` | Folder of the embedded database (default `.data/pglite`). |
| `SEED_DEMO` | `false` stops the embedded database from being seeded. |
| `DEMO_MODE` | `true` makes a production server a demonstration: embedded database with demo data, and the demo accounts on the sign-in page. Never set it on a real university's portal. |
| `DEFAULT_TENANT_SLUG` | Which university this deployment serves (default `palanca`). |
| `PUBLIC_URL` | The portal's address, printed on activation slips and on receipts (where to check them). Required in production; in development the request's address is used. |
| `CRON_SECRET` | Enables the daily reminders and late-fee task at `/api/tarefas/propinas`. |

In production, set `DATABASE_URL` and `PUBLIC_URL`; migrations run on start and no demo data is seeded. Without them (and without `DEMO_MODE=true`) the server refuses every request and logs which variable is missing, rather than running on demo data. Schedule a daily call to `/api/tarefas/propinas` with `Authorization: Bearer $CRON_SECRET`.

Sign-in throttling counts failures per email and per client address. The address comes from the `X-Forwarded-For` header, so put the portal behind a proxy that sets it; a client that forges the header escapes only the per-address limit, not the per-account one.

## Scripts and tests

- `npm test`: 164 tests in 17 files, against an in-memory database seeded with the demo university:
  - grading engine and its examples;
  - registration rules and CSV parsing;
  - the grade workflow, including notifications;
  - registration and activation;
  - administration: staff accounts, permissions, faculty/course scope, suspension, settings, activity log and academic structure;
  - payment reminders and late fees, including after payments and cancellations at the Tesouraria;
  - adding missing demo accounts to an existing demo database;
  - sign-in and activation through the real server actions: identical errors, account and address locks, suspended accounts;
  - the production configuration check;
  - the Tesouraria permissions: role defaults, individual grants, scope;
  - reading amounts typed in kwanzas (`48 500,00`, `48.500`) and the reference rule per payment method;
  - the public receipt check: codes however typed, what it shows and hides, reversed receipts, and the per-address limit;
  - Tesouraria operations: recording, reversing and cancelling with their refusals, double submits, two cashiers on one balance, scope, the student account, debtors and the daily closing;
  - the payments ledger: invoice status from payments, reversals, receipt numbering under concurrency, the database's refusals, and late fees on partly paid propinas;
  - attendance calculations: late arrivals as absences, justified absences, thresholds, the edit window, times and dates;
  - attendance: who may take the roll, lesson dates, duplicate lessons and marks, enrolled students only, drafts hidden, submitting, stale and simultaneous saves, corrections with reasons and their history, the docente's deadline and the Secretaria after it, students seeing only their own marks, justification requests and decisions, warnings, the overview and scope;
  - the attendance permissions, and saving the attendance rules in Definições.
- `npm run test:e2e`: builds the app and runs the browser tests (`e2e/`, Playwright) against a fresh demo university in `.data/pglite-e2e`, deleted before each run. They sign in as every role, register a student who then activates the account, validate and publish a pauta, follow a payment from the Tesouraria to the printed receipt, the public check, the student's portal, a reversal and the cash closing, and follow a lesson from the docente's roll call (draft, submit, a refused duplicate) to the student's justification request, the Secretaria's decision, a later correction with a reason, and the attendance export. Locally they use the installed Google Chrome; elsewhere run `npx playwright install chromium` once.
- `npm run typecheck`, `npm run lint`, `npm run build`
- CI (`.github/workflows/ci.yml`) runs lint, type check, tests, a check that every schema change has a migration, the build and the browser tests on every pull request and on `main`; when the browser tests fail, their report and traces are kept for a week.
- `npm run db:generate`: create a migration after editing `src/db/schema.ts`
- `npm run db:reset`: delete the local embedded database

## Project layout

```
src/app/estudante     student portal
src/app/docente       grade entry and roll call
src/app/academico     Secretaria Académica: pautas, students, attendance, fee plans, regulation
src/app/admin         Administração
src/app/tesouraria    Tesouraria: payments, receipts, debtors, cash closing
src/app/verificar     public receipt check
src/app/ativar        account activation
src/app/actions       server actions (forms)
src/app/api/tarefas   scheduled tasks
src/lib/dal           data layer: every query, permission and scope check
src/lib/permissions.ts  roles and permissions
src/lib/grading.ts    grading engine
src/lib/attendance.ts attendance rules and calculations
src/db                schema, connection, demo seed
drizzle/              migrations
e2e/                  browser tests (Playwright)
```

## How it works

- **Next.js 16** (App Router, Cache Components). Pages render a static shell; per-user data streams in behind Suspense. Mutations are Server Actions.
- **Drizzle ORM on PostgreSQL** (`src/db/schema.ts`, migrations in `drizzle/`).
- **Tailwind CSS 4**: design tokens in `src/app/globals.css`.

### Multi-university readiness

Every institutional table has a `tenant_id` pointing at `institutions`, and composite indexes start with it. All queries go through the data-access layer in `src/lib/dal/`, which scopes every read and write to the signed-in user's tenant. Each university has its own profile, faculties, departments, courses, calendar (academic years and semesters), grading regulations, fees, administrators and settings (`institutions.settings`).

The deployment currently serves one university, chosen by `DEFAULT_TENANT_SLUG` (default `palanca`). To serve several, resolve the tenant from the request host in `tenantSlug()` (`src/lib/config.ts`), which sign-in, activation and the receipt check all use. Adding PostgreSQL Row-Level Security on `tenant_id` is the natural next hardening step.

### Academic structure

Universidade → Faculdades → Departamentos → Cursos → Disciplinas (plano curricular, by year and semester). Each academic year has semesters. A **turma** groups students of one course, year and regime (regular, pós-laboral, fim de semana). An **offering** is a disciplina taught to a turma in a semester by a docente.

### Configurable grading

`src/lib/grading.ts` is a pure engine driven by a `GradingRules` record stored in `grading_schemes`: scale, pass mark, continuous/exam weights, exam admission minimum, exemption (dispensa) threshold, minimum exam grade, rounding and decimals. A regulation can be set for the university, a course or a single disciplina. The academic office edits the university regulation at `/academico/regulamento`, with a live preview.

The default (50% avaliação contínua + 50% exame, rounded half up, pass at 10/20) reproduces the example table in the brief: 14 + 15 → 15 Aprovado, 16 + 13 → 15 Aprovado, 9 + 8 → 9 Reprovado.

### Grade publication workflow

```
rascunho ──submit──▶ submetida ──validate──▶ validada ──publish──▶ publicada
   ▲                     │                      │
   └──── devolvida ◀─────┴─────── return ───────┘
```

1. The assigned lecturer enters grades (`/docente/pautas/[id]`). Changing a grade that was already recorded requires a reason.
2. The lecturer submits; submission is refused while any student has no final grade.
3. An academic administrator validates, or returns the pauta to the lecturer with a reason.
4. The administrator publishes; every student on the pauta gets a notification.
5. Students read grades only through `src/lib/dal/student.ts`, whose queries join pautas with `status = 'publicada'`. Unpublished or unapproved grades never reach the student portal.

Every grade edit and every transition is written to `grade_audit_log` (user, timestamp, old and new value, reason) and shown on the lecturer and reviewer screens.

How classmates appear on a published pauta is a per-university setting (`pautaVisibility`): full names, student numbers only (the default), or only the student's own row.

### Student registration and account activation

Students don't sign themselves up: the Secretaria Académica registers them (`/academico/estudantes`), and each student then activates their own account.

1. **Register one student** (`/academico/estudantes/novo`): identification (name, BI, birth date), contact and address, course, year, turma and regime. The system assigns the student number (`<ano de ingresso><sequência>`, e.g. `20260001`, from a per-year counter that skips numbers already taken), creates the institutional email (`nome.apelido@<domínio>`, numbered when two students share a name), enrols the student in the turma's disciplines and, if ticked, issues the matrícula and the monthly propinas from the course's fee plan, starting with the current month.
2. **Import a spreadsheet** (`/academico/estudantes/importar`): download the template, fill one row per student in Excel, save as CSV (`;` or `,`, UTF-8 or Windows-1252 both work). The preview checks every row (invalid BI, impossible dates, unknown course or turma, turma from another year, BI already registered or repeated in the file) before anything is saved. Valid rows are then registered in one transaction: all of them or none.
3. **Hand over the slip**: each registration prints a *Comprovativo de matrícula* with a tear-off stub holding an 8-character activation code (no look-alike characters). The code is shown once; the database keeps only its SHA-256 hash. It expires after 72 hours and locks after 5 wrong attempts.
4. **Activate** (`/ativar`, linked from the sign-in page): the student enters their student number (or institutional email), BI and code, and chooses a password. Errors don't reveal whether an account exists until the BI matches. On success the student is signed in.
5. **Lost slip or forgotten password**: on the student's record, *Gerar novo código* / *Repor acesso* issues a new code and revokes the previous one; activating it replaces the password and signs out other sessions.

An account that has not been activated has no password at all (`users.password_hash` is null), so it cannot be signed in to. Fee plans per course and academic year are edited at `/academico/propinas` (also open to the finance role); changing a plan does not alter invoices already issued.

Set `PUBLIC_URL` to the portal's address so the slips print it; otherwise the address of the current request is used.

### Sign-in protection

- **One answer for every failure.** An unknown email, a wrong password and an account that hasn't been activated all get the same message, and each runs the same password check, so neither the message nor the response time tells someone which emails have accounts. A suspended account is only reported to someone who typed its correct password.
- **Throttling** (`src/lib/dal/throttle.ts`, table `auth_attempts`): 5 wrong passwords for one email lock it for 15 minutes, counted from the last failure; 20 from one address lock that address; activation allows 10 wrong attempts (unknown student, wrong BI or code) per address, on top of the 5-attempt lock on each code. Unknown emails lock the same way. A successful sign-in clears that email's failures. Only SHA-256 hashes of emails and addresses are stored, and rows older than a day are deleted.
- **Activity log**: the first failure of a burst (`auth.falha`) and the lock (`auth.bloqueio`) are recorded, not every attempt, so the log can't be flooded.
- **Production guard** (`src/lib/config.ts`, checked at server start by `src/instrumentation.ts` and again when the database connects): a production server without `DATABASE_URL` or `PUBLIC_URL` refuses to serve, unless it is explicitly a demonstration server (`DEMO_MODE=true`). The demo accounts are decided per request, so a build can never bake them into a real portal's sign-in page.

### Administração

The university administrator works at `/admin` (demo account *Administração*). Other staff reach the area only for the parts their permissions allow, and the header links between the areas a person can use (Docência, Área Académica, Tesouraria, Administração).

**Staff accounts** (`/admin/utilizadores`): create docentes, Secretaria Académica, Tesouraria and administrator accounts. Each gets an institutional email and, for docentes, a staff number (`D0001`…), then activates with a printed code exactly like students do (email + BI + code at `/ativar`). From a person's page the administrator can change the role (which ends their open sessions), issue a new access code, or suspend the account with a reason. A suspended account can't sign in and its sessions end at once; nothing is deleted, so grades and records keep their author. Nobody can change their own role or suspend themselves, and the last active administrator is protected. Students are listed here too, but they are registered by the Secretaria.

**Permissions** (`/admin/permissoes`, rules in `src/lib/permissions.ts`): every role carries a fixed set of permissions, and an administrator can grant individual people extra ones, for example letting a head of department validate pautas. Checks are enforced in the data layer, not only by hiding links.

The Tesouraria permissions: *registar pagamentos* and *ver relatórios da tesouraria* belong to every Tesouraria account; *anular pagamentos* and *anular cobranças* are granted to individual people (for example the head of the Tesouraria), because a role's defaults can only be added to, never taken away. The administrator holds all of them. All four work inside a faculty or course scope.

| Permission | Secretaria Académica | Tesouraria | Administrador |
|---|---|---|---|
| Validar e devolver pautas | ✓ | | ✓ |
| Publicar pautas | ✓ | | ✓ |
| Alterar o regulamento de avaliação | ✓ | | ✓ |
| Registar estudantes | ✓ | | ✓ |
| Consultar presenças | ✓ | | ✓ |
| Corrigir presenças e decidir justificações | ✓ | | ✓ |
| Definir planos de propinas | ✓ | ✓ | ✓ |
| Registar pagamentos | | ✓ | ✓ |
| Ver relatórios da tesouraria | | ✓ | ✓ |
| Anular pagamentos | | granted individually | ✓ |
| Anular cobranças | | granted individually | ✓ |
| Gerir a estrutura académica | | | ✓ |
| Alterar os dados da universidade | | | ✓ |
| Ver o registo de actividade | | | ✓ |
| Gerir utilizadores e permissões | | | ✓ (never granted individually) |

Docentes and students have no permissions beyond their own portal: a docente edits only the pautas, and takes the roll only in the lessons, of disciplinas assigned to them.

**Âmbito (scope)**: a docente, Secretaria or Tesouraria account can be limited to one faculty or one course, from the person's page or when creating the account. A limited person keeps only the permissions that make sense inside it (validate and publish pautas, register students, the two attendance permissions, fee plans, and the four Tesouraria permissions) and sees and changes only the pautas, students, fee plans and payments of courses in that faculty or course. University-wide powers (the grading regulation and everything in Administração) are not available to a limited person, and an administrator is never limited. Submitted pautas are announced only to reviewers whose scope covers the course. The header shows the person's scope; the filters live in `src/lib/dal/scope.ts`.

**University settings** (`/admin/definicoes`): name, NIF, contacts, address, the email domain for new accounts, how classmates appear on published pautas, the payment reminder and late-fee rules (below), and the attendance rules (see *Attendance*).

**Academic structure** (`/admin/estrutura`): faculties, departments and courses; each course's plano curricular by year and semester; the calendar (academic years, semesters, and which semester is current); and turmas. *Abrir disciplinas do plano* on a turma creates its offerings for the year's disciplinas, each with its pauta, and enrols the turma's students; running it again only adds what is missing. A docente is then assigned to each disciplina and is notified. Anything already in use (a course with students, a turma with disciplinas) can't be removed.

**Activity log** (`/admin/actividade`): sign-ins and failed sign-in attempts, account activation, account and permission changes, student registration, structure and settings changes, every pauta transition, every payment recorded or reversed (linking to its receipt) and charge cancelled, and every lesson submitted or corrected, draft deleted and justification decided (linking to the lesson), newest first and filterable by kind. General events are stored in `audit_log`; pauta events come from `grade_audit_log` (first-time grade entry is left out of the general view).

### Payments ledger

What the Tesouraria stands on (`src/lib/finance.ts`, `src/lib/dal/ledger.ts`, migrations `0005_payments_ledger` and `0006_payment_request_key`):

- **One source of truth.** An invoice's status (*pendente*, *parcial*, *paga*) is derived from its valid payments by `recomputeInvoiceStatus`, called in the same transaction as every payment or reversal. An invoice is never *paga* without payments that cover it. Only *anulada* is set by hand, and the database requires a cancellation date with it (`cancelled_at`, `cancelled_by`, `cancellation_reason`).
- **Payments are never deleted.** A mistake is reversed: `status = 'anulada'` with `reversed_at`, `reversed_by` and a reason (the database refuses a reversal without them). Reversed payments still appear in the student's history, struck through, and their receipt says it is not valid; they don't count towards what was paid.
- **Who and when.** Each payment records `recorded_by` and `recorded_at`. Payments from before the Tesouraria (the demo data) have no `recorded_by`.
- **Receipt numbers** (`RC-2026/00001`) come from `receipt_counters`, one sequence per university and calendar year in Luanda time, taken inside the payment's transaction, so numbers never repeat and a failed payment leaves no gap.
- **Verification codes.** Every payment gets a random 16-character code (printed as `3F9A-0C1B-77DE-42B1`), with the address of the public check (see *Receipt check*).
- **Duplicates refused by the database.** Invoice references are unique per university, and the same transaction reference can't be entered twice for one payment method unless the first payment was reversed. Amounts must be positive. Bank deposit (*depósito bancário*) is a payment method.
- **Tesouraria operations** (`src/lib/dal/finance.ts`):
  - `recordPayment` locks the invoice, refuses an amount above what is still owed, a payment on a paid or cancelled charge, a future date or one over a year old, and a missing reference for any method but cash; it takes the next receipt number, recomputes the status, logs `pagamento.registado` and notifies the student. A form submitted twice (same request key) records one payment, and the same bank or Multicaixa reference is refused with the receipt that already has it.
  - `reversePayment` (needs *anular pagamentos* and a reason) keeps the payment, reopens the charge, logs and notifies.
  - `cancelInvoice` (needs *anular cobranças* and a reason) only cancels a charge with no valid payments, and takes its unpaid late fee with it.
  - Reads: `findStudents` (number, name, BI or email, with what each owes), `getStudentAccount`, `getPaymentForStaff`, `listDebtors`, and `cashSummary` for the daily closing (every receipt issued that day, the valid ones totalled by method and by cashier, and the reversals made that day; a cashier without the reports permission sees only their own).
  - Everything is limited to the person's faculty or course scope; payment events have their own *Tesouraria* filter in the activity log.
- **Existing data.** The migration recalculates every invoice's status from its payments, gives each payment a code, continues each year's receipt numbering after the highest existing number, and gives any duplicate reference a `-2` suffix.

### Tesouraria

The cashier's area (`/tesouraria`, on top of the operations above). A Tesouraria account lands here; the administrator reaches it from the area switcher.

- **Contas**: search by student number, name, BI or email. A student's account shows what is open, overdue and paid, every charge with its status, and every payment, reversed ones struck through.
- **Registar pagamento**: pick the charge (the amount fills in with what is still owed; less is recorded as a partial payment), the method, the transaction reference (not asked for cash) and the date. The form carries a request key, so a double click records one payment. It ends on the printable receipt, which carries the verification code and who recorded it.
- **Anular**: a payment is reversed from its receipt page and a charge without payments is cancelled from the account, each with a reason and only with the matching permission.
- **Fecho de caixa** (`/tesouraria/caixa`): one day at a time. Every receipt issued that day is listed by number, reversed ones marked and left out of the totals; totals by method and by cashier, cash on its own to count against the till, and the reversals made that day. Printable. With the reports permission, any cashier's day; without it, only one's own.
- **Dívidas** (`/tesouraria/dividas`): students with charges past their due date, largest debt first, with a CSV download for Excel or LibreOffice (semicolons, comma decimals, formulas neutralised).

### Receipt check

`/verificar` is public: whoever is handed a receipt (an employer, a scholarship office, a parent) types the code printed at its foot and sees what the university has on record, to compare with the paper (`src/lib/dal/verification.ts`).

- **What it shows**: valid or reversed (with the date, never the reason), the university and its NIF, receipt number, payment date and time, what was paid, the amount, and the payer's first name and initials (*Edvânia M. S.*). Never the student number, BI, course or full name.
- **Codes however typed**: lower case, spaces or no dashes all work; the result page's address carries the tidy code, so a receipt link can be shared. That page is kept out of search engines and sends no referrer.
- **Rate limit**: 20 well-formed but unknown codes from one address within 15 minutes block that address for 15 minutes, real codes included (same `auth_attempts` table and hashing as sign-in). Malformed codes and successful checks cost nothing. Codes are 64 random bits, so the limit stops scripted probing rather than guessing.

### Payment reminders and late fees

Set in *Definições → Propinas* (`src/lib/dal/fees.ts`):

- **Reminder**: N days before a payment is due, the student gets one notice in the portal with the amount, date and payment reference. 0 turns reminders off.
- **Late fee (multa)**: when a propina is still unpaid after its due date, a separate *Multa por atraso* charge of X% of what is still owed is added once, with its own reference (`MT` + the propina's reference), and the student is notified. A late fee is never itself fined. Late fees apply only to propinas due on or after the start date the administrator sets, so switching them on never fines old debts all at once; with no start date there are no late fees.
- **What counts as paid**: only charges still open (*pendente* or *parcial*) are reminded or fined, and only on what valid payments leave owing. A charge paid in full at the Tesouraria, or cancelled, gets neither; a partly paid one is reminded of, and fined on, the rest; a reversed payment reopens its charge to both.

The rules run when a student opens the portal, and for every student from a daily task: call `GET` or `POST /api/tarefas/propinas` with `Authorization: Bearer $CRON_SECRET` from any scheduler (the endpoint is disabled when `CRON_SECRET` is unset). Running it more than once a day, or at the same time as a student's page load, never duplicates a reminder or a fine.

### Attendance

Rules and calculations in `src/lib/attendance.ts`; queries, permissions and changes in `src/lib/dal/attendance.ts`; tables `attendance_sessions`, `attendance_records`, `attendance_audit_log`, `absence_justifications` and `attendance_alerts` (migration 0007).

- **A lesson** (aula) belongs to one disciplina offered to one turma. Only the docente assigned to it opens lessons, only for dates in its semester that have already happened. A lesson is identified by its date and start time, and a timetable slot is given once a day, so the same lesson can't be entered twice, even at a slightly different time. The discipline page lists the timetabled lessons of the last two weeks that still have no roll call.
- **The roll call**: each enrolled student (and only those) is marked *presente*, *atraso*, *falta* or *falta justificada*, once per lesson. Drafts save as often as needed and are seen by nobody else; submitting needs every student marked, and from then on the lesson counts and the students see it.
- **Corrections**: the docente may correct a submitted lesson for a set number of days, the Secretaria (with *corrigir presenças*) after that; always with a reason. Each change keeps the old and new mark, who and when, in the lesson's history; the student is notified and the change appears in the activity log. A draft opened by mistake can be deleted; submitted lessons never are.
- **Two people at once**: every save carries the version of the lesson it was made on, and the lesson row is locked while saving; a save based on an older version is refused with a message to reload, instead of overwriting.
- **The percentage**: (lessons − absences that count) ÷ lessons, over submitted lessons only. Every *N* late arrivals count as one absence; justified absences never count. Below the warning level the student is warned, below the minimum told they risk losing the exam; warnings start from the 4th lesson and are sent once per level (again if the student recovers and falls back).
- **Justifications**: a student asks, with a reason, for an absence to be justified; one open request per absence, and a refused one can be asked again. The Secretaria within whose scope the course falls is notified, accepts (the falta becomes justified, in the lesson's history) or refuses with an explanation; the student is told either way.
- **Rules** in *Definições → Presenças*: minimum attendance (75 %), warning level (85 %), late arrivals per absence (3, or 0 for never) and days the docente may correct (7). Databases created before these settings use those defaults.
- **Attendance recorded before this module** (demo data, or an older database) was turned into submitted lessons by the migration, one per disciplina and day at its timetable time, without changing any mark.

