# UniversityOS

Academic platform for Angolan universities: a student portal (notas, pautas, horários, presenças, propinas, documentos), lecturer grade entry, and an academic office that validates and publishes pautas.

Interface in Portuguese (Angola), amounts in Kwanza (Kz), dates as DD/MM/YYYY in Africa/Luanda time, phone numbers as +244.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:3000. With no `DATABASE_URL`, the app runs an embedded PostgreSQL (PGlite) in `.data/pglite`, applies migrations, and seeds a fictional university ("Universidade Palanca") on first start. The sign-in page lists one-click demo accounts:

| Account | Email | Lands on |
|---|---|---|
| Estudante | `estudante@unipalanca.test` | `/estudante` |
| Docente | `docente@unipalanca.test` | `/docente` |
| Área Académica | `academico@unipalanca.test` | `/academico` |
| Administração | `admin@unipalanca.test` | `/admin` |

A Tesouraria account (`tesouraria@unipalanca.test`, lands on `/academico/propinas`) is seeded too, without a button. All demo accounts share the password in `src/db/seed.ts` (`DEMO_PASSWORD`). Reset the demo data with `npm run db:reset` (stop the dev server first). If your `.data/pglite` was created before student registration existed, reset it once: migrations add the new tables, but the demo fee plans and first-year turmas come from the seed. The demo administrator is added to an existing demo database automatically.

For production, set `DATABASE_URL` to a PostgreSQL database; migrations run on start and no demo data is seeded (`SEED_DEMO` only applies to the embedded database). Demo accounts are hidden on the sign-in page unless `DEMO_MODE=true`.

## Scripts

- `npm test`: unit tests (grading engine, registration rules, CSV parsing), plus integration tests for the grade workflow, student registration and activation, and administration (staff accounts, permissions, suspension, settings, activity log, academic structure), against an in-memory database
- `npm run typecheck`, `npm run lint`, `npm run build`
- `npm run db:generate`: create a migration after editing `src/db/schema.ts`

## How it is built

- **Next.js 16** (App Router, Cache Components). Pages render a static shell; per-user data streams in behind Suspense. Mutations are Server Actions.
- **Drizzle ORM on PostgreSQL** (`src/db/schema.ts`, migrations in `drizzle/`).
- **Tailwind CSS 4**: design tokens in `src/app/globals.css`.

### Multi-university readiness

Every institutional table has a `tenant_id` pointing at `institutions`, and composite indexes start with it. All queries go through the data-access layer in `src/lib/dal/`, which scopes every read and write to the signed-in user's tenant. Each university has its own profile, faculties, departments, courses, calendar (academic years and semesters), grading regulations, fees, administrators and settings (`institutions.settings`).

The deployment currently serves one university, chosen by `DEFAULT_TENANT_SLUG` (default `palanca`). To serve several, resolve the tenant from the request host at sign-in (`src/app/actions/auth.ts`). Adding PostgreSQL Row-Level Security on `tenant_id` is the natural next hardening step.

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

### Administração

The university administrator works at `/admin` (demo account *Administração*). Other staff reach the area only for the parts their permissions allow, and the header links between the areas a person can use (Docência, Área Académica, Administração).

**Staff accounts** (`/admin/utilizadores`): create docentes, Secretaria Académica, Tesouraria and administrator accounts. Each gets an institutional email and, for docentes, a staff number (`D0001`…), then activates with a printed code exactly like students do (email + BI + code at `/ativar`). From a person's page the administrator can change the role (which ends their open sessions), issue a new access code, or suspend the account with a reason. A suspended account can't sign in and its sessions end at once; nothing is deleted, so grades and records keep their author. Nobody can change their own role or suspend themselves, and the last active administrator is protected. Students are listed here too, but they are registered by the Secretaria.

**Permissions** (`/admin/permissoes`, rules in `src/lib/permissions.ts`): every role carries a fixed set of permissions, and an administrator can grant individual people extra ones, for example letting a head of department validate pautas. Checks are enforced in the data layer, not only by hiding links.

| Permission | Secretaria Académica | Tesouraria | Administrador |
|---|---|---|---|
| Validar e devolver pautas | ✓ | | ✓ |
| Publicar pautas | ✓ | | ✓ |
| Alterar o regulamento de avaliação | ✓ | | ✓ |
| Registar estudantes | ✓ | | ✓ |
| Definir planos de propinas | ✓ | ✓ | ✓ |
| Gerir a estrutura académica | | | ✓ |
| Alterar os dados da universidade | | | ✓ |
| Ver o registo de actividade | | | ✓ |
| Gerir utilizadores e permissões | | | ✓ (never granted individually) |

Docentes and students have no permissions beyond their own portal: a docente edits only the pautas of disciplinas assigned to them.

**Âmbito (scope)**: a docente, Secretaria or Tesouraria account can be limited to one faculty or one course, from the person's page or when creating the account. A limited person keeps only the permissions that make sense inside it (validate and publish pautas, register students, fee plans) and sees and changes only the pautas, students and fee plans of courses in that faculty or course. University-wide powers (the grading regulation and everything in Administração) are not available to a limited person, and an administrator is never limited. Submitted pautas are announced only to reviewers whose scope covers the course. The header shows the person's scope; the filters live in `src/lib/dal/scope.ts`.

**University settings** (`/admin/definicoes`): name, NIF, contacts, address, the email domain for new accounts, how classmates appear on published pautas, and the payment reminder and late-fee rules (below).

**Academic structure** (`/admin/estrutura`): faculties, departments and courses; each course's plano curricular by year and semester; the calendar (academic years, semesters, and which semester is current); and turmas. *Abrir disciplinas do plano* on a turma creates its offerings for the year's disciplinas, each with its pauta, and enrols the turma's students; running it again only adds what is missing. A docente is then assigned to each disciplina and is notified. Anything already in use (a course with students, a turma with disciplinas) can't be removed.

**Activity log** (`/admin/actividade`): sign-ins and failed sign-in attempts, account activation, account and permission changes, student registration, structure and settings changes, and every pauta transition, newest first and filterable by kind. General events are stored in `audit_log`; pauta events come from `grade_audit_log` (first-time grade entry is left out of the general view).

### Payment reminders and late fees

Set in *Definições → Propinas* (`src/lib/dal/fees.ts`):

- **Reminder**: N days before a payment is due, the student gets one notice in the portal with the amount, date and payment reference. 0 turns reminders off.
- **Late fee (multa)**: when a propina is still unpaid after its due date, a separate *Multa por atraso* charge of X% of what is still owed is added once, with its own reference (`MT` + the propina's reference), and the student is notified. A late fee is never itself fined. Late fees apply only to propinas due on or after the start date the administrator sets, so switching them on never fines old debts all at once; with no start date there are no late fees.

The rules run when a student opens the portal, and for every student from a daily task: call `GET` or `POST /api/tarefas/propinas` with `Authorization: Bearer $CRON_SECRET` from any scheduler (the endpoint is disabled when `CRON_SECRET` is unset). Running it more than once a day, or at the same time as a student's page load, never duplicates a reminder or a fine.
