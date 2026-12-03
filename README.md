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

All demo accounts share the password in `src/db/seed.ts` (`DEMO_PASSWORD`). Reset the demo data with `npm run db:reset` (stop the dev server first).

For production, set `DATABASE_URL` to a PostgreSQL database; migrations run on start and no demo data is seeded (`SEED_DEMO` only applies to the embedded database). Demo accounts are hidden on the sign-in page unless `DEMO_MODE=true`.

## Scripts

- `npm test`: grading engine unit tests, plus the grade workflow integration tests against an in-memory database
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
