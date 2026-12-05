# UniversityOS

Academic platform for Angolan universities. Students follow their grades, timetable, attendance, fees and documents; docentes enter grades and take the roll; the Secretaria Académica registers students and validates and publishes pautas; the Tesouraria records payments and issues receipts that anyone can check online; the administration manages staff, permissions, the academic structure and university settings.

Everything is in Portuguese (Angola): amounts in Kwanza (Kz), dates as DD/MM/YYYY in Luanda time, phone numbers as +244, BI and NIF formats checked.

## What we have so far

**Status, December 2026.** The base portal is done, and so is Phase 1 of the roadmap, the Tesouraria: a real payments ledger, the cashier's screens, numbered receipts with a public check, and payment instructions for students that match how the Tesouraria works, with the university's bank accounts as the administrator sets them. Phase 2, attendance, is done too: docentes take the roll lesson by lesson, students see their attendance and ask for absences to be justified, the Secretaria follows who is near the limit, and pautas exclude from the exam whoever falls below the minimum, unless the Secretaria admits them case by case with a reason on record. The Secretaria now also processes document requests (of the kinds the administrator keeps in *Definições*, each with its text, indicative time and emolumento, paid at the Tesouraria before the document is issued; issued declarations and certificates carry a code anyone can check, and can be annulled) and keeps each turma's timetable and test and exam dates, in rooms with a known number of seats, kind, building, equipment and faculty, around the times each docente can't teach (every week or on one date), with docentes or Secretaria staff assigned to invigilate tests, and a lesson calendar of holidays, breaks and cancelled lessons that the students see and the attendance counts follow; docentes have their own timetable page, and every timetable prints. Staff read their own notifications from a bell in every staff area, and a validated pauta keeps the grading rules it was validated under. The rest of the technical audit is done too: recurso and época especial pautas, regulations per course or disciplina, the Secretaria correcting, suspending and renewing a student (one at a time or a whole turma, with the year suggested from the disciplinas still owed), everyone's own password and idle sessions, security headers, an activity log the database won't let anyone edit, paged lists, a health check, error reports and migrations as a deploy step. Sign-in for every role, student registration and activation, grade entry and publishing a pauta, the whole Tesouraria path, the lecturer's roll call, issuing a document, building a timetable, keeping rooms and a docente's availability, changing one's own password, correcting a student, a regulation for one disciplina, opening a recurso, adding a bank account, adding a kind of document with its own text and renewing a turma in a new academic year are covered by browser tests, on top of 315 unit and integration tests; CI runs both on every pull request.

| Area | Who uses it | What works | Where |
|---|---|---|---|
| Front page | Anyone | What the portal does for each kind of person, the academic year step by step, the public check of receipts and documents, common questions, and the way to sign in or activate an account; someone signed in goes straight to their area | `/` |
| Student portal | Estudante | Current-semester grades, all published grades and pautas, timetable and exam dates (with any lessons or tests at the same time marked), attendance (with how many more lessons may be missed by the end of the semester), fees with receipts and how to pay them, notifications, document requests, printable histórico académico, personal data | `/estudante` |
| Grade entry | Docente | Enter avaliação contínua and exam grades for assigned disciplinas, submit the pauta, see what was returned and why | `/docente` |
| Roll call | Docente | Open a lesson of an assigned disciplina, mark each student present, late, absent or justified, save as a draft and submit; correct within a set number of days, with a reason; history per disciplina and turma, and how many more lessons each student may miss | `/docente/presencas` |
| Docente's timetable | Docente | The week's lessons across turmas, the tests and exams of their disciplinas and those they invigilate, the times they can't teach; printable | `/docente/horario` |
| Attendance follow-up | Secretaria Académica | Attendance per student and disciplina with filters by faculty, course, turma and disciplina; who is near or below the minimum, and how many more lessons they may miss; CSV export; justification requests; corrections after the docente's deadline; admitting a student to the exam despite the absences, case by case, with a reason kept on record (and revoking it) | `/academico/presencas`, `/academico/presencas/admissoes` |
| Pauta review | Secretaria Académica | Validate, return with a reason, or publish submitted pautas; students below the attendance minimum are shown as *Excluído por faltas*; every change is audited | `/academico` |
| Document requests | Secretaria Académica | Requests in order of arrival, with whether the emolumento is paid; take one in hand, issue it once paid (its content is frozen and it gets a verification code), refuse it with an explanation (an unpaid emolumento goes with it), record its collection, annul an issued one with a reason (its code then checks as annulled; the replacement can be free); the student is told and prints the digital copy | `/academico/documentos` |
| Timetables and exam dates | Secretaria Académica | Each turma's weekly lessons and its frequências and exames per semester; clashes in the turma, the room or the docente are refused, and so are rooms too small for the turma and times the docente can't teach; tests also check the docente and invigilators (docentes or Secretaria staff) are free, and are flagged when too few people watch over them or when a student also sits another test then; students, the docente and invigilators are told of every test set, moved or cancelled; rooms outgrown by enrolment are flagged and the Secretaria told; printable | `/academico/horarios` |
| Rooms | Secretaria Académica | The university's rooms: seats, kind, building, equipment and the faculty that looks after each; retire a room no longer used | `/academico/horarios/salas` |
| Lesson calendar | Secretaria Académica, Docente, Estudante | Days without lessons (holidays, breaks) for the university or one faculty, and single lessons cancelled with a reason; students see both on their timetable and are told of each cancellation; no roll call is asked for them, and they don't count as lessons to come | `/academico/horarios/calendario`, `/docente/horario`, `/estudante/horario` |
| Docentes' availability | Secretaria Académica, Docente | The times each docente can't teach, every week (every semester or in one) or on a single date, kept by the docente on their timetable or by the Secretaria | `/academico/horarios/docentes`, `/docente/horario` |
| Grading regulations | Secretaria Académica | The university's regulation and others for chosen courses or disciplinas: scale, pass mark, weights, exam admission and exemption rules, rounding, how a recurso is graded, with live preview; changes reach only pautas not yet validated | `/academico/regulamento` |
| Recurso and época especial | Secretaria Académica, Docente | From a published época normal pauta, open the recurso for everyone who failed or missed the exam, and the época especial for the students chosen; the docente enters the exam, and the pauta goes through the same steps | `/academico/pautas/[id]` |
| Student registration | Secretaria Académica | Register one student or import a CSV spreadsheet; automatic student number, institutional email, turma enrolment and fees; printable registration slip with activation code | `/academico/estudantes` |
| Student records | Secretaria Académica | Correct personal data, change turma or regime, suspend, reactivate, annul or record the end of the course with a reason, and renew the matrícula each academic year with its charges, one student or a whole turma at once with the year suggested from the disciplinas still owed; put a student in a disciplina still owed from an earlier year, taken with another turma, with clashes in their timetable shown; list filtered by *por activar*, *por renovar* and *suspensos e anulados*, 50 to a page | `/academico/estudantes/[id]` |
| Account activation | Students and staff | First access with the code from the slip, BI and student number or email; the person chooses their own password | `/ativar` |
| Own account | Everyone | Change one's own password (other devices are signed out) or sign out the other devices; staff from the name in their area's header | `/estudante/perfil`, `/docente/conta`, `/academico/conta`, `/tesouraria/conta`, `/admin/conta` |
| Tesouraria | Tesouraria | Find a student, record a payment against a charge and print the numbered receipt; reverse a payment or cancel a charge with a reason; debtors list with a CSV download; daily cash closing by method and by cashier; reports per academic year by month, course and kind of charge, with CSV | `/tesouraria`, `/tesouraria/relatorios` |
| Receipt and document check | Anyone, no sign-in | Type the code printed on a receipt or an issued document to see whether it is genuine (and a receipt still valid): university, receipt number or document, date, amount, and the holder's first name and initials | `/verificar` |
| Fee plans | Secretaria, Tesouraria | Matrícula and monthly propina per course and academic year | `/academico/propinas` |
| Payment reminders and late fees | Automatic | Notice N days before each due date; one late fee per late propina, from a start date; both follow what the Tesouraria records | Student portal, `/api/tarefas/propinas` |
| Staff notifications | Docente, Secretaria, Tesouraria, Administrador | A bell with the number unread in every staff area's header: pautas to validate or returned, disciplinas assigned, absences to justify, invigilation, rooms outgrown; each links to the page concerned | `/docente/notificacoes`, `/academico/notificacoes`, `/tesouraria/notificacoes`, `/admin/notificacoes` |
| Staff accounts | Administrador | Create docentes, Secretaria, Tesouraria and administrators; change role; reissue access; suspend and reactivate | `/admin/utilizadores` |
| Permissions and scope | Administrador | Fixed permissions per role, extra permissions per person, and limiting a person to one faculty or course | `/admin/permissoes`, each person's page |
| Academic structure | Administrador | Faculties, departments, courses, curriculum, academic calendar, turmas, opening disciplinas and assigning docentes | `/admin/estrutura` |
| University settings | Administrador | Identification, contacts, email domain, pauta visibility, payment reminders and late fees, attendance rules, the bank accounts students pay into (IBANs checked) | `/admin/definicoes` |
| Document kinds | Administrador | The documents students may ask for: name, explanation, indicative time, emolumento and what it says (one of the four standard texts, or the university's own text with the student's data filled in); reorder, retire from the list, or delete one never asked for | `/admin/definicoes/documentos` |
| Activity log | Administrador | Sign-ins, failed attempts (the first of a burst and the lock), account and permission changes, registrations, every pauta step, payments, reversals and cancelled charges, submitted and corrected lessons, justification decisions and admissions to the exam despite absences, document requests and each step on them, timetable and exam changes, structure and settings changes | `/admin/actividade` |
| Sign-in protection | Everyone | One answer for unknown email, wrong password and unactivated account; an account is locked for 15 minutes after 5 wrong passwords, an address after 20; activation limited to 10 wrong attempts per address; sessions end after 8 idle hours for staff, 72 for students | `/entrar`, `/ativar` |
| Health check | Operations | 200 when the database answers and has every migration, 503 otherwise | `/api/saude` |

Built in this order (`git log --oneline`): student portal and grade workflow → student registration and activation → Administração area → faculty/course scope, reminders and late fees → *Phase 1:* production guards, sign-in throttling and CI → payments ledger → Tesouraria permissions → Tesouraria operations → Tesouraria screens, public receipt check, student payment instructions and browser tests → *Phase 2:* attendance → duplicate offerings refused, exam exclusion for absences, document requests, timetables and exam dates → rooms with seats, docentes' availability, the docente's timetable and printable timetables → room kinds, buildings and faculties, outgrown rooms flagged, availability per semester and checked for tests, invigilators, the staff menu on phones → room equipment, single-day absences, Secretaria staff as invigilators and how many are needed, notices when students outgrow a room, the other-areas menu on phones → staff notifications, grading rules frozen on validated pautas → the rest of the audit: own password and idle sessions, security headers, an append-only activity log, correcting, suspending and renewing students, recurso and época especial, regulations per course and disciplina, paged lists, health check, error reports and migrations as a deploy step.

The technical audit that planned Phase 1, with a status line for each step and the findings still open for later phases, is in [docs/audit/phase-0-technical-audit.md](docs/audit/phase-0-technical-audit.md).

## Not built yet

Payments, as far as Phase 1 goes:

- **No Multicaixa, bank or TPA integration**: the Tesouraria records every payment by hand, so nothing arrives on its own. Students pay at the Tesouraria or bring the proof of a transfer to one of the university's accounts, and the portal tells them so.
- **Bank accounts are only shown**: up to three, the same for every course and every kind of charge. A payment isn't matched to the account it went into, and the receipt doesn't say which; a statement can't be imported. The IBAN is checked (Angolan form and check digits), not whether the account exists or who holds it.
- **Partial payments** are always accepted (overpayments never); there is no setting to forbid them.
- **Reports are per academic year**: each charge falls in the month of its due date, so a year's months always add up (charged = paid + owed). Cash received is shown per month too, but only for that year's charges. Nothing per turma or per cashier per month (the daily closing has the cashier), no comparison between years, and no charts beyond the paid bars.
- **Concurrency** (two cashiers, one balance; receipt numbering) is tested on the embedded database, not yet on a production PostgreSQL server.

Attendance, as far as Phase 2 goes:

- **Justification documents** are handed in at the Secretaria; the portal takes the student's explanation, not an upload.
- **No QR or self check-in**: the docente takes the roll.
- **Lessons left are counted from the weekly timetable and the lesson calendar**: every slot from today until the day before the época normal exam (or the end of the semester) counts as a lesson to come, except on days without lessons and lessons cancelled. A make-up lesson (reposição) isn't known in advance: it counts once its roll call is submitted. A disciplina without a timetable shows no figure. The exclusion itself is still decided on the lessons actually submitted.
- **Admission to the exam despite absences** is decided only while the docente is still entering the época normal pauta: once submitted, the Secretaria returns it first; once validated, the exclusion stands. The reason is typed, not a scanned medical note, and is shown only to staff with access to attendance and in the activity log. An admission covers the época normal; recurso and época especial follow their own admission rules.
- **The lesson calendar is typed each year**: holidays aren't worked out (Carnaval and Sexta-feira Santa move with Easter), so the Secretaria marks the year's days; the demo seeds 2026/27's. A day without lessons is a whole day, for the university or one faculty (not a course or a turma), and can't be marked over lessons already recorded or a test. A lesson is cancelled one date at a time (from today on, or up to two weeks back for one that wasn't given), not moved: a make-up lesson is recorded at its real time in the roll call. Only lessons to come can have a cancellation undone; students aren't told of a cancellation after the date. Existing databases start with an empty calendar.
- **Notes on a mark** (observações) are typed on wide screens only; on a phone the roll call shows the four marks.
- **Concurrency** (two people editing one lesson) is tested on the embedded database, not yet on a production PostgreSQL server.

Documents and timetables:

- **Document fees are paid before issuing**, at the Tesouraria like any charge: there is no "pay at collection" option. An unpaid request stays open until the Secretaria refuses it (its charge is then cancelled). Refusing a request already paid doesn't refund it: the student is sent to the Tesouraria, and the portal has no refunds. A fee changed in *Definições → Documentos* applies to requests made afterwards; requests from before fees existed stay free.
- **No PDF made by the server**: issued documents are printed (or saved as PDF) from the browser; the original is signed and stamped by hand.
- **A kind of document says one of five things**: the four standard texts (matrícula, frequência, the grades passed, the full record) or the university's own text, in which the student's data come from a fixed list of fields ({nome}, {curso}, {ano}…); there are no conditions, tables or images in it, and the closing formula and signature block are the same for every kind. Once a kind has been asked for, what it says can't change (retire it and create another); its name, explanation, time and fee can, and apply to what is issued from then on. Issued documents keep the name and text they were issued with. At most 20 kinds. Public holidays don't count in the indicative time.
- **An annulment is final and doesn't reissue**: the Secretaria annuls an issued document and the student asks for a new one, which goes through the queue like any other; the paper original isn't tracked once it has been collected.
- **Rooms' equipment is a fixed list** (projector, computers, interactive whiteboard, sound, air conditioning, wheelchair access) kept in code; it is shown and recorded but not matched to lessons (a practical lesson isn't required to be in a room with computers). Rooms carried over from the old free-text names have no seats until the Secretaria sets them, and until then a turma isn't checked against them. A room looked after by a faculty is changed by that faculty's staff or by someone without an âmbito; anyone may book any room.
- **Rooms outgrown by enrolment are flagged, not moved**: the Secretaria staff who keep that turma's timetable are notified when students registered by the Secretaria take a booking over the room's seats, and the booking shows in red until someone picks another room. Students added to a disciplina another way (opening a disciplina for a turma that already has students) can't outgrow a room, since a new disciplina has no bookings yet.
- **A single day off cancels lessons only when asked**: a docente's absence on one date blocks tests and invigilation that day; ticking *Cancelar as aulas desse período* also cancels that docente's lessons in that time and tells the students, with the reason typed (lessons with a roll call are left alone). A docente can't mark a time when they already have a test or invigilation then (or, for a weekly period, a lesson); the Secretaria must move it first. Weekly lessons don't block a test or invigilation at the same time, since a test usually replaces the lessons that day.
- **Invigilators are docentes or Secretaria staff** (up to 8 per test), chosen from those in the Secretaria's âmbito; Tesouraria and administration staff can't be assigned. The number needed is one per so many enrolled students (40 unless the administrator changes it under *Definições*, 0 to turn it off), counting the disciplina's docente: a test with fewer is flagged, not refused, so it can be set before the invigilators are known.
- **Printing comes from the browser** (or save as PDF): the turma's timetable from *Horários*, the student's and the docente's from their *Horário*. The server makes no PDFs: that would need a PDF library added to the project, which was decided against for now.
- **One weekly pattern per semester**: no alternating weeks or one-off changes (a lesson moved for one week is simply recorded at its real time in the roll call).
- **A student's clashes are flagged, not refused**: a test set at the same time as another test of a student who takes a disciplina with another turma is saved with a warning, and flagged on both tests, both turmas, the student's page and the student's own timetable; the Secretaria decides what to move. Weekly lessons that clash this way are shown on the student's page and timetable, but not on the turma's timetable. The flag covers tests to come only.
- **Disciplinas owed are taken with another turma one by one**: from earlier years of the course, not passed, opened this academic year for another turma, while its época normal pauta is still being entered. Nothing checks precedences or credit limits, there is no fee for it, and a student can only leave one that holds none of their grades or attendance.

Student records, resits and regulations:

- **The suggested year counts disciplinas, not credits or precedences**: a student moves up while owing up to a set number of disciplinas (2 unless changed in *Definições*), whatever their weight, and nothing checks that a disciplina's prerequisites were passed. While pautas of the year are still unpublished, the student is *a confirmar* rather than guessed. A renewal only covers the current academic year, and at most 200 students are renewed at once.
- **A turma change is refused once the old turma holds the student's grades or attendance**: moving a student mid-semester would need those carried over, which isn't done.
- **Annulling a matrícula keeps its unpaid charges**: the Tesouraria cancels them if the university forgives them; nothing is refunded.
- **The época especial is the Secretaria's choice** among the students not yet passing; the portal doesn't know the regulation's reasons (trabalhador-estudante, illness, finalista) and keeps no record of why each was admitted.
- **Recurso exam dates** are set like any other exam under *Horários* (época de recurso); opening the pauta doesn't create one, and there is no fee for a recurso.
- **Regulations apply as a whole**: a course or disciplina follows one regulation entirely; there is no overriding a single rule.

Operations:

- **Nothing has run on a PostgreSQL server yet**: the tests and the demo use PGlite (PostgreSQL 17 in WebAssembly). `npm run db:migrate`, the migration check and the append-only triggers are written for PostgreSQL and tested on PGlite only. See [docs/operations.md](docs/operations.md) before the first real deployment.
- **The Content-Security-Policy allows inline scripts and styles**: the static shells of Cache Components can't carry a per-request nonce. It still blocks scripts from other sites, framing, plugins and forms posting elsewhere.
- **Error reports go to a log line and, optionally, a webhook**: no particular error-tracking service is wired in.

Also not built:

- **Email and SMS**: notifications appear only inside the portal.
- **Self-service password reset**: a forgotten password is reset by the Secretaria (students) or the administrator (staff) issuing a new code.
- **Several universities in one deployment**: the data is ready for it (see *Multi-university readiness*), but each deployment serves one.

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
2. **Área Académica**: the pauta appears in *Por validar*. Return it with a reason, or validate and then publish it. In *Sistemas Operativos* (also waiting), Edvânia is *Excluído por faltas*: her attendance there is below the minimum.
3. **Estudante**: published grades appear in *Notas* and *Pautas*. *Presenças* shows the percentage per disciplina (Sistemas Operativos is below the minimum, with a warning in *Notificações*); open a disciplina to see each lesson, how many more may be missed by the end of the semester and how that is counted, and ask for an absence to be justified. In *Propinas*, a propina that is past its due date has a separate late fee, and one due within 10 days produces a reminder in *Notificações*. This needs fresh demo data, and which months are affected depends on today's date.
4. **Tesouraria**: search for *Edvânia*, record a payment on her overdue propina and print the receipt; reverse it from the receipt page and see the charge reopen; cancel a future propina with a reason. Then check *Fecho de caixa* (the reversed receipt is listed but not counted), *Dívidas* with its CSV, and *Relatórios* for this year and 2025/2026 (all paid). Type a receipt's verification code at `/verificar` without signing in, before and after the reversal. Sign in as the student to see the receipt, the notifications and *Como pagar* under *Propinas*, with the university's two accounts (at a made-up bank) and a button to copy each IBAN; the administrator changes them in *Definições → Pagamentos por transferência*.
5. **Área Académica → Presenças**: filter by disciplina or *Em risco*, export the CSV, and decide the justification requests (one is waiting in the demo data); accepting turns the falta into a justified absence for the student. In *Admissões a exame*, admit a student at risk (for example Délcia Afonso Pedro in Matemática Discreta) with a reason: the overview marks them, and the docente's pauta shows *Admitido ao exame pela Secretaria*. Revoke it with a reason and it moves to the history.
6. **Área Académica → Documentos**: open Edvânia's *Certificado de notas* (in preparation), issue it, then record its collection. Sign in as the student to open and print it from *Documentos*, and type its verification code at `/verificar`. Back as the Secretaria, *Anular o documento* with a reason: the same code now shows *Documento anulado*. Refuse one of the other requests with an explanation and see it in the student's list. As the student, ask for a *Declaração de matrícula*: it costs 1 500 Kz in the demo, and the request shows the reference to pay. The Secretaria sees it *Por pagar* and can't issue it until the Tesouraria records the payment on the student's account. Amounts, and the kinds themselves, are set in *Administração → Definições → Documentos*; the demo also has a *Declaração para bolsa de estudo* with the university's own text. Ask for it as the student and open the request as the Secretaria: it shows what the document will say before it is issued.
7. **Área Académica → Horários**: open turma *EI1-M1* (first year, no timetable yet), add a lesson on Monday at 08:00 in *Sala B-12* (refused: EI2-M1 is there), then in another room (refused too if its docente teaches EI2-M1 then), then on Saturday; set a prova de frequência, and try *Sala de Reuniões C-3* (8 seats) for EI2-M1: refused, the turma doesn't fit. *Imprimir horário* gives the week on one page. In *EI2-M1*, a slot with recorded lessons can be changed but not deleted. Under *Salas*, add a room, change its seats, or retire one (refused while it is booked). Under *Docentes*, Mateus Kiala can't teach on Friday afternoons; try a lesson of his then, or a test of his on a Friday afternoon. When setting a test, open *Vigilantes* and pick docentes or Secretaria staff; one already in another test then is refused, and a test with too few people for its students is flagged. Under *Salas*, tick a room's equipment. Isabel Cassoma watches over the 11/12/2026 frequência of Matemática Discreta. Sign in as the **Docente**: *Horário* shows his week across turmas and his disciplinas' tests; add a time he can't teach, every week or on one date (a weekly time when he already has a lesson is refused). In *Calendário*, see the year's holidays and the Christmas break, mark a day without lessons, and cancel a lesson; sign in as the student to see it under *Horário* and in *Notificações*. As the docente, *Horário* shows Matemática Discreta cancelled on 08/12/2026 (seeded), and a lesson can be cancelled or put back there.
8. **Área Académica → Estudantes**: register a student, print the slip, then sign out and activate the account at `/ativar` with the code. Try *Importar* with the downloadable template.
   Open Edvânia's record: correct her neighbourhood, try moving her to another turma (refused: she has grades there), and see the *Matrículas por ano*. *Por renovar* lists who has no matrícula this academic year; *Renovar matrículas* renews a whole turma at once once a new academic year is current (make one current under *Administração → Estrutura → Calendário* and create its turmas first): each student gets a suggested year and turma, and those *a confirmar* are left for you to tick.
   Search for *20250186* (Celso Nzinga Mbala, EI2-M1, owes Matemática from the 1st year): under *Disciplinas de outras turmas*, *Inscrever numa disciplina em atraso* with turma EI1-N1. Then in *Horários*, set a test of EI2-M1 and one of EI1-N1's Matemática an hour later on the same day: the second is saved with a warning, both tests and both turmas are flagged, and Celso's record lists the clash.
   In *Pautas → Publicadas*, open *Estatística* (1.º ano): six students failed, so *Abrir pauta de recurso* opens a pauta with them; the época especial lets you tick whom to admit. In *Regulamentos*, create one, set how a recurso is graded and tick a disciplina it applies to.
   Click your name in the header to change your password or sign out other devices.
9. **Administração**:
   - create a staff account, then give a docente the extra permission to validate pautas;
   - limit the Secretaria to *Faculdade de Ciências Económicas e Gestão*, then sign in as Área Académica: no pautas or students appear, and *Regulamentos* is gone;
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
| `MIGRATE_ON_START` | `true` lets the app migrate PostgreSQL itself when it starts in production (single instance only). Without it, run `npm run db:migrate` when deploying. |
| `ERROR_REPORT_URL` | Also POST every server error, as JSON, to this address (an error-tracking service's webhook). |
| `RELEASE` | A release name or commit, added to every error report. |

In production, set `DATABASE_URL` and `PUBLIC_URL`, and run `npm run db:migrate` before starting each release: the app checks the database has every migration and refuses to start otherwise. No demo data is seeded. Deploying, the health check at `/api/saude`, error reports, backups, restoring and rolling back are described in [docs/operations.md](docs/operations.md). Without them (and without `DEMO_MODE=true`) the server refuses every request and logs which variable is missing, rather than running on demo data. Schedule a daily call to `/api/tarefas/propinas` with `Authorization: Bearer $CRON_SECRET`.

Sign-in throttling counts failures per email and per client address. The address comes from the `X-Forwarded-For` header, so put the portal behind a proxy that sets it; a client that forges the header escapes only the per-address limit, not the per-account one.

## Scripts and tests

- `npm test`: 303 tests in 36 files, against an in-memory database seeded with the demo university:
  - grading engine and its examples;
  - registration rules and CSV parsing;
  - the grade workflow, including notifications and the rules a validated pauta keeps when the regulation changes;
  - recurso and época especial: who is admitted, only the exam entered, the resit rule, the result the student sees;
  - regulations per course and disciplina: which one a pauta follows, assigning, deleting;
  - one's own password, other sessions, idle sessions and the purge;
  - the Secretaria's changes to a student: personal data, turma, status and yearly renewal, and the list's filters and pages;
  - moving up a year: the suggestion from disciplinas owed and unpublished, renewing a turma student by student with refusals reported, the fee plan checked first, scope;
  - the append-only activity log; the migration check; error reports without personal data;
  - the staff areas: who may open which, and where each person lands;
  - registration and activation;
  - administration: staff accounts, permissions, faculty/course scope, suspension, settings, activity log and academic structure;
  - payment reminders and late fees, including after payments and cancellations at the Tesouraria;
  - the university's bank accounts: Angolan IBANs however typed, their check digits, the rows of the settings form (empty ones dropped, missing fields and repeated accounts refused), saving and what counts as a change;
  - adding missing demo accounts to an existing demo database;
  - sign-in and activation through the real server actions: identical errors, account and address locks, suspended accounts;
  - the production configuration check;
  - the Tesouraria permissions: role defaults, individual grants, scope;
  - reading amounts typed in kwanzas (`48 500,00`, `48.500`) and the reference rule per payment method;
  - the public receipt check: codes however typed, what it shows and hides, reversed receipts, and the per-address limit;
  - Tesouraria operations: recording, reversing and cancelling with their refusals, double submits, two cashiers on one balance, scope, the student account, debtors and the daily closing;
  - Tesouraria reports: who may read them, every view adding up to the same totals, overdue against the date, a payment counted in the month received and dropped when reversed, the year and course filters and scope;
  - the payments ledger: invoice status from payments, reversals, receipt numbering under concurrency, the database's refusals, and late fees on partly paid propinas;
  - attendance calculations: late arrivals as absences, justified absences, thresholds, the edit window, times and dates;
  - lessons left before exclusion: the timetable's lessons to come up to the época normal exam or the end of the semester, less those given, the absences the minimum allows over them, the wording for the student, the warning that says when the minimum can no longer be reached, and the overview counting the same way;
  - attendance: who may take the roll, lesson dates, duplicate lessons and marks, enrolled students only, drafts hidden, submitting, stale and simultaneous saves, corrections with reasons and their history, the docente's deadline and the Secretaria after it, students seeing only their own marks, justification requests and decisions, warnings, the overview and scope;
  - the attendance permissions, and saving the attendance rules in Definições;
  - exclusion from the exam for absences: the outcome rule, the pauta from saving to submission, lifting it when absences are justified;
  - admission to the exam despite absences: only the Secretaria within its scope, with a reason, only for students at risk; the exclusion lifted on the pauta and the exam grade accepted; the student and docente told without the reason; one at a time; refused while the pauta is submitted and on a validated one; revoking it excludes the student again;
  - opening a turma's disciplinas twice, at the same time, still opens each once;
  - document requests: one open request per kind, none while propinas are overdue, the Secretaria's steps and their refusals, scope, frozen content, the student's copy, the public check, annulment and its reason kept private, working-day deadlines;
  - document fees: the charge made on asking, issuing only once paid in full, a refusal cancelling an unpaid fee and keeping a paid one, a fee waived by the Tesouraria, a free replacement after the Secretaria's mistake (once), an overdue fee stopping new requests, and setting a kind's fee;
  - document kinds: the text's fields (unknown ones, unpaired braces, the student's name required), filling them in, the form's checks, codes and the purpose line; the defaults and their order, creating a kind with its own text, issuing it with the text frozen, the model locked and deletion refused once asked for, retiring and bringing back, a retired kind's open requests, reordering, deleting a draft, the limit;
  - disciplinas owed taken with another turma: what is offered, enrolling once, leaving only without grades or attendance; students' clashes: tests at the same time flagged on both turmas and for the student, recurso and época especial counted only for those admitted, lessons at the same time;
  - the lesson calendar: days without lessons as typed, refused over recorded lessons or a test and for another faculty, the counts of lessons to come; cancelling a lesson (its docente or the Secretaria only, on its weekday, not on a holiday, not once given, not twice), who is told, undoing it, roll calls refused on cancelled lessons and holidays, a day off cancelling that day's lessons, what the student sees;
  - timetables and exam dates: times and dates as typed, Luanda time, clashes by turma, room and docente, slots with recorded lessons, scope, and who is told about a test;
  - rooms and availability: unique names, kind, building and faculty, who may change which room, seats against turma size (and cuts below a booking), bookings outgrown by enrolment, retiring and deleting, carried-over room names, equipment, the docente's unavailable times (every semester, one, or a single date) kept by themself or the Secretaria, invigilators (docentes and Secretaria staff), the checks on the docente and invigilators of a test and how many are needed, the notice when new students outgrow a room, and the docente's own timetable.
- `npm run test:e2e`: builds the app and runs the browser tests (`e2e/`, Playwright) against a fresh demo university in `.data/pglite-e2e`, deleted before each run. They sign in as every role, register a student who then activates the account, validate and publish a pauta, follow a payment from the Tesouraria to the printed receipt, the public check, the student's portal, a reversal and the cash closing, read the Tesouraria's reports by month for this year and last and download one as CSV (refused to a docente), follow a lesson from the docente's roll call (draft, submit, a refused duplicate) to the student's justification request, the Secretaria's decision, a later correction with a reason, and the attendance export, show the student and the docente how many more lessons can be missed, have the Secretaria mark a day without lessons and the docente cancel a lesson that the student then sees with its reason and in their notifications, and put it back, have the Secretaria admit a student to the exam despite absences (shown on the overview and the docente's pauta) and revoke it, enter and correct grades and submit a pauta (the Secretaria is told through its notifications), issue a requested certificate, check its code publicly and annul it, ask for a declaration with an emolumento that can be issued only after the Tesouraria records its payment, build a turma's timetable with a refused room clash and a test date with invigilators and print it, add a laboratory with its building, faculty and equipment, have the docente block an afternoon every week and a morning on one date, and reach the area's pages and the other areas on a phone. They put a student in a disciplina owed with another turma, set two tests an hour apart that he sits, see the warning, the flag on the test and in the summary and on his page, and take him out again. They also check the security headers and the health check, have a docente change their own password (the other browser is signed out), the Secretaria correct a student and find who must renew, create a regulation for one disciplina, and follow a recurso from opening it to the docente entering only the exam and the student seeing the recurso result. An administrator adds a bank account (a mistyped IBAN is refused first), which the student then sees under *Como pagar* and the Tesouraria when recording a transfer. An administrator adds a kind of document with its own text (a field it can't use is refused first); the student asks for it, the Secretaria reads what it will say and issues it, the student's copy carries her data, and once asked for the kind can only be retired. They check the front page too (the tabs, the document check from there, the way to sign-in and first access, and that someone signed in goes straight to their area). The last file opens a new academic year and its turmas as the administrator, then renews one student of a turma with the suggested year and turma, and the student is told. Locally they use the installed Google Chrome; elsewhere run `npx playwright install chromium` once.
- `npm run typecheck`, `npm run lint`, `npm run build`
- CI (`.github/workflows/ci.yml`) runs lint, type check, tests, a check that every schema change has a migration, the build and the browser tests on every pull request and on `main`; when the browser tests fail, their report and traces are kept for a week.
- `npm run db:generate`: create a migration after editing `src/db/schema.ts`
- `npm run db:migrate`: apply pending migrations to the PostgreSQL in `DATABASE_URL` (a deploy step)
- `npm run db:reset`: delete the local embedded database

## Project layout

```
src/app/estudante     student portal
src/app/docente       grade entry, roll call and timetable
src/app/academico     Secretaria Académica: pautas, students, attendance, documents, timetables, fee plans, regulation
src/app/admin         Administração
src/app/tesouraria    Tesouraria: payments, receipts, debtors, cash closing, reports
src/app/verificar     public check of receipts and issued documents
src/app/ativar        account activation
src/app/actions       server actions (forms)
src/app/api/tarefas   scheduled tasks
src/app/api/saude     health check
src/lib/dal           data layer: every query, permission and scope check
src/lib/permissions.ts  roles and permissions
src/lib/grading.ts    grading engine
src/lib/attendance.ts attendance rules and calculations
src/lib/documents.ts  what a document can say, the default kinds, request states
src/lib/timetable.ts  timetable and exam-date rules
src/lib/calendar.ts   lesson calendar: days without lessons, cancelled lessons
src/lib/bank.ts       the university's bank accounts and IBAN checks
src/db                schema, connection, demo seed
drizzle/              migrations
scripts/migrate.mjs   applies migrations when deploying
e2e/                  browser tests (Playwright)
docs/                 technical audit, operations guide
```

## How it works

- **Next.js 16** (App Router, Cache Components). Pages render a static shell; per-user data streams in behind Suspense. Mutations are Server Actions.
- **Drizzle ORM on PostgreSQL** (`src/db/schema.ts`, migrations in `drizzle/`).
- **Tailwind CSS 4**: design tokens in `src/app/globals.css`.

### Multi-university readiness

Every institutional table has a `tenant_id` pointing at `institutions`, and composite indexes start with it. All queries go through the data-access layer in `src/lib/dal/`, which scopes every read and write to the signed-in user's tenant. Each university has its own profile, faculties, departments, courses, calendar (academic years and semesters), grading regulations, fees, administrators and settings (`institutions.settings`).

The deployment currently serves one university, chosen by `DEFAULT_TENANT_SLUG` (default `palanca`). To serve several, resolve the tenant from the request host in `tenantSlug()` (`src/lib/config.ts`), which sign-in, activation and the receipt check all use. Adding PostgreSQL Row-Level Security on `tenant_id` is the natural next hardening step.

### Academic structure

Universidade → Faculdades → Departamentos → Cursos → Disciplinas (plano curricular, by year and semester). Each academic year has semesters. A **turma** groups students of one course, year and regime (regular, pós-laboral, fim de semana). An **offering** is a disciplina taught to a turma in a semester by a docente; a turma takes each disciplina once a semester (a unique index; *Abrir disciplinas* can be clicked twice, or by two people at once, and opens each once).

### Configurable grading

`src/lib/grading.ts` is a pure engine driven by a `GradingRules` record stored in `grading_schemes`: scale, pass mark, continuous/exam weights, exam admission minimum, exemption (dispensa) threshold, minimum exam grade, rounding and decimals. A regulation can be set for the university, a course or a single disciplina: a disciplina's own regulation wins over its course's, and that over the university's. The academic office keeps them at `/academico/regulamento`, with a live preview: a new regulation starts from the university's rules, and each lists the courses and disciplinas that follow it. One a pauta has used can't be deleted.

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

Validation recomputes the final grades with the regulation in force and freezes those rules on the pauta (`grade_sheets.rules_snapshot`, migration 0017). From then on the pauta, for the Secretaria, the docente and the students, is shown and judged by the frozen rules, so editing the regulation later changes no validated or published result. Returning a validated pauta to the docente unfreezes it. Pautas validated before migration 0017 were given the rules of their regulation as it stood when the migration ran.

Every grade edit and every transition is written to `grade_audit_log` (user, timestamp, old and new value, reason) and shown on the lecturer and reviewer screens.

**Exclusion for absences.** A student whose attendance in the disciplina is below the minimum in *Definições → Presenças* (submitted lessons only, from the 4th one) is excluded from the exam: the pauta shows *Excluído por faltas* with the percentage, the exam grade can't be entered, and the result is *excluído* whatever the grades, without needing any grade typed in. It is worked out again on every save, on submission and on validation, so a justification accepted in the meantime lifts it; a pauta validated or published keeps it as it was then (`grades.excluded_for_absence`). The Secretaria (*gerir presenças*, within its scope) can admit a student at risk to the exam anyway, at *Presenças → Admissões a exame*, with a reason (`exam_admissions`, migration 0022; one active admission per student and disciplina, revoked ones kept with who, when and why). It works only while the época normal pauta is in *rascunho* or *devolvida*, and runs through the same exclusion check, so the pauta, the docente's screen and the student's attendance page all follow it. The student and docente are notified without the reason; the activity log keeps it (`presenca.admissao_exame`, `presenca.admissao_revogada`). Queries and changes in `src/lib/dal/exam-admissions.ts`.

**Recurso and época especial.** Once an época normal pauta is published, its page offers the Secretaria to open the recurso, for every student who failed or missed the exam, and the época especial, for the students it ticks among those not yet passing (after the recurso, if there was one). Each is a pauta of its own, with only the admitted students, through the same steps. The docente enters only the exam (or the absence); the continuous grade is carried over from the época normal and can't be changed. The final grade follows the regulation's *recurso* rule: the exam alone (the default) or weighted like the normal exam, with the exam minimum and pass mark as usual; exemption, admission and exclusion for absences belong to the época normal only. Admitted students and the docente are notified. A student's result in force is that of the latest published época they sat: normal, then recurso, then especial.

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

**After registration** (the student's page, `/academico/estudantes/[id]`): the Secretaria corrects personal data (checked like a registration; each field changed goes to the activity log and the student is told), moves the student to another turma of the same year or changes the regime (the disciplinas follow; refused once the old turma holds the student's grades or attendance), changes the matrícula's state with a reason (*matriculado* → *suspensa*, *anulada* or *curso concluído*; a suspension can be lifted; an annulment and a conclusion are final), and renews it for the current academic year: the year of study, the turma and that year's charges, once per year. Under *Disciplinas de outras turmas* the Secretaria puts the student in a disciplina still owed (an earlier year of the course, not passed) that another turma has this academic year, while that disciplina's época normal pauta is still being entered; the student is told, and its lessons, tests, pauta and roll call include them. The same card lists any lessons or tests at the same time in the student's timetable. A student is taken out again only while it holds none of their grades or attendance. `students.status` is the life-cycle; `enrollments` has one row per academic year. Suspended, annulled and finished students get no fee reminders or late fees. The list filters by *por activar*, *por renovar* (an active matrícula without this year's enrolment) and *suspensos e anulados*, 50 to a page.

**Moving up a year** (`/academico/estudantes/renovar`, `src/lib/progression.ts`, `src/lib/dal/renewal.ts`): once a new academic year is current, the students still to renew are grouped by the turma they were in (or *Sem turma*). For each student the plan's disciplinas up to their year of study are counted: *em atraso* (taken, with no pass in any época) and *sem nota publicada* (no published result yet, including disciplinas never opened). A student owing no more than *Disciplinas em atraso para transitar* (*Definições → Matrículas*, 2 by default) moves up; one owing more repeats; one who could go either way once the missing results come in is *a confirmar*; a student in the course's last year who owes nothing *pode concluir* (the conclusion is recorded on their page, not here). *Transita* and *repete* rows come ticked, the others don't; each row's year and turma can be changed, and the turma suggested is one of that year with the same regime and shift as the student's last. Each student is then renewed on their own, as on their page (same checks, same notice, the year's charges if ticked), so one refusal doesn't stop the others: the refused are listed with the reason. The fee plan is checked before anyone is renewed. When more than one is renewed, the activity log also gets one line for the batch, besides each student's own. The same suggestion, year and turma, shows on the student's page in the single renewal form.

### Sign-in protection

- **One answer for every failure.** An unknown email, a wrong password and an account that hasn't been activated all get the same message, and each runs the same password check, so neither the message nor the response time tells someone which emails have accounts. A suspended account is only reported to someone who typed its correct password.
- **Throttling** (`src/lib/dal/throttle.ts`, table `auth_attempts`): 5 wrong passwords for one email lock it for 15 minutes, counted from the last failure; 20 from one address lock that address; activation allows 10 wrong attempts (unknown student, wrong BI or code) per address, on top of the 5-attempt lock on each code. Unknown emails lock the same way. A successful sign-in clears that email's failures. Only SHA-256 hashes of emails and addresses are stored, and rows older than a day are deleted.
- **Activity log**: the first failure of a burst (`auth.falha`) and the lock (`auth.bloqueio`) are recorded, not every attempt, so the log can't be flooded.
- **Sessions** last 7 days at most, and end after 8 hours without use for staff, 72 for students; the time last used is written at most every 5 minutes, and the daily task deletes expired and idle sessions. Everyone can change their own password (the current one is required, wrong guesses are throttled like sign-in, and neither the BI nor the student number is accepted), which signs out their other devices, or sign out the other devices alone.
- **Security headers** on every page (`next.config.ts`): a Content-Security-Policy that loads nothing from other sites and forbids framing, plugins and forms posting elsewhere, plus `X-Frame-Options`, `X-Content-Type-Options`, `Referrer-Policy`, HSTS and `Permissions-Policy`.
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
| Tratar pedidos de documentos | ✓ | | ✓ |
| Gerir horários e calendário de provas | ✓ | | ✓ |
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

**University settings** (`/admin/definicoes`): name, NIF, contacts, address, the email domain for new accounts, how classmates appear on published pautas, the payment reminder and late-fee rules (below), the attendance rules (see *Attendance*), and the bank accounts for transfers (below).

**Academic structure** (`/admin/estrutura`): faculties, departments and courses; each course's plano curricular by year and semester; the calendar (academic years, semesters, and which semester is current); and turmas. *Abrir disciplinas do plano* on a turma creates its offerings for the year's disciplinas, each with its pauta, and enrols the turma's students; running it again only adds what is missing. A docente is then assigned to each disciplina and is notified. Anything already in use (a course with students, a turma with disciplinas) can't be removed.

**Activity log** (`/admin/actividade`): sign-ins and failed sign-in attempts, account activation, account and permission changes, student registration, structure and settings changes, every pauta transition, every payment recorded or reversed (linking to its receipt) and charge cancelled, and every lesson submitted or corrected, draft deleted and justification decided (linking to the lesson), newest first and filterable by kind. General events are stored in `audit_log`; pauta events come from `grade_audit_log` (first-time grade entry is left out of the general view). Both tables refuse updates and deletes in the database itself (triggers, migration 0019), so the log can't be edited, by the app or by anyone using its database user.

### Bank accounts

The administrator keeps up to three accounts in *Definições → Pagamentos por transferência* (`settings.bankAccounts`, `src/lib/bank.ts`): bank, holder and IBAN. The IBAN may be typed with spaces, dots or in lower case; it is kept as 25 characters and must be Angolan (AO and 23 digits) with check digits that hold (ISO 13616, mod 97), so a mistyped or swapped digit is refused. Empty rows are dropped; a row begun needs all three fields, and the same account can't be entered twice. Saving logs `definicoes.alteradas` with *contas bancárias* among what changed. The student's *Propinas* lists them under *Como pagar* (anchor `#como-pagar`, linked from a document's emolumento), IBANs in groups of four with a button that copies the IBAN without spaces, and asks for the charge's reference in the transfer's description; with no accounts it sends the student to the Tesouraria for them, as before. The Tesouraria sees the same accounts when recording a transfer, deposit or Multicaixa Express payment.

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
- **Registar pagamento**: pick the charge (the amount fills in with what is still owed; less is recorded as a partial payment), the method, the transaction reference (not asked for cash) and the date. For a transfer, deposit or Multicaixa Express payment, the university's accounts show under the form, to check the proof against. The form carries a request key, so a double click records one payment. It ends on the printable receipt, which carries the verification code and who recorded it.
- **Anular**: a payment is reversed from its receipt page and a charge without payments is cancelled from the account, each with a reason and only with the matching permission.
- **Fecho de caixa** (`/tesouraria/caixa`): one day at a time. Every receipt issued that day is listed by number, reversed ones marked and left out of the totals; totals by method and by cashier, cash on its own to count against the till, and the reversals made that day. Printable. With the reports permission, any cashier's day; without it, only one's own.
- **Dívidas** (`/tesouraria/dividas`): students with charges past their due date, largest debt first, with a CSV download for Excel or LibreOffice (semicolons, comma decimals, formulas neutralised).
- **Relatórios** (`/tesouraria/relatorios`, reports permission; `src/lib/dal/treasury-reports.ts`): one academic year (the current one unless another is chosen), all courses in the person's âmbito or one of them. Totals of what was charged, paid, still owed and already overdue, late fees, and cancelled charges apart. *Por mês* puts each charge in the month of its due date and adds what was received in that month, by payment date in Luanda time; *Por curso* and *Por tipo de cobrança* split the same totals. Reversed payments don't count. The monthly and per-course tables download as CSV, in the same format as the debtors list; the page prints.

### Receipt and document check

`/verificar` is public: whoever is handed a receipt or an issued declaration or certificate (an employer, a scholarship office, a parent) types the code printed at its foot and sees what the university has on record, to compare with the paper (`src/lib/dal/verification.ts`). For a document it shows whether it is valid or was annulled (with the date, never the reason), the university, the document's title, the date it was issued and the holder's first name and initials.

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
- **Lessons left** (`lessonsAhead`, `absenceAllowance` in `src/lib/attendance.ts`; `lessonsAheadFor` in the DAL): the lessons to come are the turma's weekly timetable slots from today until the day before the disciplina's época normal exam, or the semester's last day if earlier or there is none, less lessons already submitted on those dates, lessons cancelled and days without lessons (see *Lesson calendar*). With the lessons the student has been marked in, that makes the planned total; the minimum allows ⌊planned × (100 − minimum) ÷ 100⌋ absences that count, and what is left is that less the absences so far. The student sees it per disciplina (with how it is counted), the docente per student, the Secretaria on students at risk and in the CSV, and the warnings say it too.
- **Justifications**: a student asks, with a reason, for an absence to be justified; one open request per absence, and a refused one can be asked again. The Secretaria within whose scope the course falls is notified, accepts (the falta becomes justified, in the lesson's history) or refuses with an explanation; the student is told either way.
- **Rules** in *Definições → Presenças*: minimum attendance (75 %), warning level (85 %), late arrivals per absence (3, or 0 for never) and days the docente may correct (7). Databases created before these settings use those defaults.
- **Attendance recorded before this module** (demo data, or an older database) was turned into submitted lessons by the migration, one per disciplina and day at its timetable time, without changing any mark.

### Document requests

Models, states and fee rules in `src/lib/documents.ts`; queries, permissions and changes in `src/lib/dal/documents.ts`, the kinds in `src/lib/dal/document-types.ts` (migration 0010; 0021 adds annulment; 0023 adds emolumentos; 0025 moves the kinds and their fees into `document_types`).

```
solicitado ──▶ em_processamento ──▶ disponivel ──▶ levantado
     │                │                  │              │
     └────────────────┴──▶ recusado      └──▶ anulado ◀─┘
                    (with an explanation)   (with a reason)
```

- **Kinds**: each university has its own list (`document_types`), kept by the administrator in *Definições → Documentos* (`admin.definicoes`): name, a sentence on what it confirms, indicative time (1 to 60 working days), emolumento and *what it says*: a declaração de matrícula, a declaração de frequência, a certificate of the disciplinas passed, the full record, or the university's own text, typed with fields in braces that are filled with the student's data when issued (a field not on the list, an unpaired brace or a text without `{nome}` is refused). New kinds go to the end of the list; the order can be changed. A kind that has been asked for can't change what it says, can't be deleted, and is retired instead (its open requests still go ahead); one never asked for can be deleted. Names are unique, ignoring case. Every change is logged (`documento.tipo_*`). Requests point to their kind by code (a foreign key), so a kind can't disappear under them. The four kinds that used to be fixed in code are each university's starting list, with the fees from its old settings (migration 0025); the histórico is kept retired.
- **Asking**: the student picks one of the kinds on the list and may say what it is for (printed on the document). One open request per kind (a unique index); none while propinas or other charges are overdue.
- **Emolumentos**: the administrator sets an amount per kind in *Definições → Documentos* (`document_types.fee_cents`; 0 = free). Asking for a kind with a fee creates an *emolumento* charge in the same transaction (reference `D` + student number + 6 characters, due in 7 days, in the current academic year), linked to the request (`academic_documents.invoice_id`). It is paid at the Tesouraria like any charge, appears in the student's *Propinas*, the reminders, the debtors list and the reports. The Secretaria may prepare the document but can't issue it until it is paid in full, or the Tesouraria cancels the charge (a waiver). Refusing a request cancels its unpaid charge (logged as *factura.anulada*); one already paid is kept and the student is sent to the Tesouraria. When annulling, the Secretaria says whether the mistake was its own: then the student's next request of that kind is free (`free_replacement`, and the new request's `replaces_id`, unique, so it is free once).
- **The Secretaria** (*tratar pedidos de documentos*, within its âmbito) sees requests in order of arrival, those past their indicative time flagged; takes one in hand, issues it or refuses it with an explanation, and records when the student collected the signed original. Each step keeps who and when and goes to the activity log; the student is notified when it is ready or refused. Each step is conditional on the state the screen showed, so two people can't both issue a request.
- **Issuing** freezes what the document says (the kind's name and, for one with its own text, that text with the student's data filled in; the student's record; for a certificate, the disciplinas passed with their grades, credits and average). Before issuing one with its own text, the Secretaria sees what it will say. Issuing also gives it a random 16-character verification code. The student opens and prints the digital copy from *Documentos*; a reprint next year says what it said then.
- **Annulling** an issued document (ready or already collected), for one issued with wrong data or by mistake: the Secretaria gives a reason, which stays in the record and the activity log and is sent to the student. From then on the public check shows *Documento anulado* with the date, never the reason; the digital copy is shown crossed out and isn't offered for printing; the student may ask for the same kind again. It can't be undone.

### Timetables and exam dates

Rules in `src/lib/timetable.ts`; queries and changes in `src/lib/dal/timetable.ts` (students' own clashes in `src/lib/dal/clashes.ts`); tables `schedule_entries`, `exam_sessions`, `rooms` and `lecturer_unavailability` (migration 0011 adds frequência or exame; 0012 adds rooms and availability and turns the old free-text room names into rooms, one per name ignoring case and spacing; 0013 drops the free text).

- **Weekly lessons**: per turma and semester, each a disciplina, day (Monday to Saturday), start and end (06:00 to 23:00), room and kind. A lesson can't overlap another of the same turma, in the same room, or of the same docente that semester, nor a time the docente can't teach; lessons that only touch (09:30 end, 09:30 start) are fine. A slot with recorded roll calls can be moved but not deleted; recorded lessons keep their own date and time.
- **Tests and exams**: kind (frequência or exame), época, date, time, duration and room; one can't overlap another of the same turma or in the same room. Setting, moving or cancelling one notifies the students who sit it and the docente (cancelling only if it hadn't happened yet); the docente's notice opens their own *Horário*. Those who sit a test are everyone enrolled in the disciplina for the época normal; for a recurso or época especial, once its pauta is open, only those admitted to it.
- **Students' clashes** (`src/lib/dal/clashes.ts`): a student who also takes a disciplina with another turma (see *After registration*) follows two timetables. A test that a student sits at the same time as another is saved, with a warning naming how many students; both tests list those students with the other test, both turmas count them in the summary, and the student's page (Secretaria) and *Horário* (student) show them. Weekly lessons of the student's that overlap are shown the same way on the student's page and timetable. Only tests to come are flagged.
- **Rooms**: a name (unique, ignoring case and spacing), a number of seats, a kind (sala de aula, laboratório, anfiteatro, outro espaço), an optional building, its equipment (from a fixed list), and the faculty that looks after it or none for the whole university (migrations 0014 and 0015; carried-over rooms named *Lab…* or *Anfiteatro…* got that kind). A room is chosen from the list; one with fewer seats than the students enrolled in the disciplina is refused, and a room's seats can't be cut below a lesson or exam already booked in it (from today on). Lessons this semester and tests to come whose disciplina has since outgrown the room are counted and shown in red on the turma, the summary and the rooms page; when registering students takes a booking over the seats, the staff with *Gerir horários* whose âmbito covers the turma are notified once, with a link to its timetable. A room with bookings can't be retired, and one ever used can't be deleted, only retired; a retired room stays on the bookings that had it. Anyone with *Gerir horários* books any room; someone without an âmbito adds and changes any room, someone limited to a faculty or one of its courses adds and changes that faculty's rooms only (the rooms they add are always that faculty's).
- **Docentes' availability**: periods (from, to, an optional reason) when a docente can't teach, either every week (every semester, or only one semester running or to come) or on a single date from today on (`on_date`, migration 0015). The docente keeps their own under *Horário*; the Secretaria keeps anyone's in its âmbito under *Horários → Docentes*. A weekly period blocks lessons, tests and invigilation; a single date blocks only tests and invigilation that day. A period is refused while it covers a test of theirs or one they invigilate still to come, and a weekly one also while it covers a lesson already timetabled in the semesters it applies to. Two periods only overlap if they can fall on the same day. Single dates that have passed drop off the lists.
- **Lesson calendar** (`src/lib/calendar.ts`, `src/lib/dal/calendar.ts`; tables `teaching_breaks` and `lesson_cancellations`, migration 0024): days without lessons, from a first to a last day (at most 62), with a reason and a kind (feriado, pausa lectiva, sem aulas), for the whole university or one faculty; staff limited to a faculty or course mark and remove only their faculty's. One is refused over a lesson already recorded or a test on those days, and a test can't then be set on one. A cancelled lesson is one weekly slot on one date, with the reason given to the students; its docente or the Secretaria within its âmbito cancel it, on the slot's weekday within its semester, from today on or up to two weeks back, never on a day without lessons nor once it has a roll call. Its students are told (and the docente, when the Secretaria cancels); undoing one still to come tells them again. Lessons to come (`lessonsAheadFor`) and the roll calls asked of the docente skip both, and a roll call can't be opened for either. A docente's single day off can cancel their lessons in that time. The student's and the docente's timetables show, under each lesson, whether its next date has none, and list what is coming in the next two months; the Secretaria's list is under *Horários → Calendário*.
- **Invigilators**: a test or exam may have up to 8 people watching over it besides the disciplina's own docente: docentes in the âmbito, and Secretaria staff of the whole university or of the âmbito's faculty (table `exam_invigilators`, by user since migration 0016). The disciplina's docente and each invigilator must be free: not in another test, their own or one they watch, and for docentes not unavailable then (weekly in the semester the date falls in, or that date). Weekly lessons don't count: a test usually takes their place that day. Invigilators are told when a test is set, moved or cancelled, and when they are put on or taken off it; docentes see their invigilations in *Horário*, Secretaria staff under *Horários* (*As suas vigilâncias*). Tests to come with fewer people watching than one per *Estudantes por vigilante* (a setting under *Definições*, 40 by default; the docente counts) are flagged on the test and in the summary.
- **The docente's timetable** (`/docente/horario`): their lessons this semester across every turma, their disciplinas' tests and exams to come with the number of students, the ones they invigilate (marked *Vigilância*), and their unavailable times.
- **Printing**: the turma's, the student's and the docente's timetables print as one page per week, days as columns, then the tests and exams, with the university's name and the print date.
- Checks and writes run under one lock per university, so two people saving at once can't both pass. Every change goes to the activity log, linked to the turma's timetable, the rooms page or the docentes' availability. Students see the result in *Horário* and on their home page.
