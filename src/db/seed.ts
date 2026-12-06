/**
 * Demo data for a fictional university ("Universidade Palanca", Luanda).
 * All names, numbers and amounts are invented for demonstration.
 */
import { randomBytes } from "node:crypto";
import type { DB } from "./index";
import * as s from "./schema";
import { hashPassword } from "@/lib/password";
import { formatReceiptNumber } from "@/lib/finance";
import { computeOutcome, DEFAULT_RULES } from "@/lib/grading";
import { DEFAULT_DOCUMENT_TYPES } from "@/lib/documents";
import { DEMO_ACCOUNTS, DEMO_PASSWORD } from "./demo-accounts";
export { DEMO_ACCOUNTS, DEMO_PASSWORD };

/**
 * Demo staff added after the first release. A demo database created before
 * them gets them on start, so nobody has to reset (and lose) their data.
 */
const LATER_DEMO_STAFF = [
  {
    email: "admin@unipalanca.test",
    fullName: "Domingos Ndala",
    role: "institution_admin" as const,
    phone: "+244923100500",
    biNumber: "001234567LA039",
  },
];

/** The demo university's rooms: seats, kind, building, equipment, and the faculty that looks after them (null: the whole university). */
const DEMO_ROOMS: {
  name: string;
  capacity: number;
  kind: "sala" | "laboratorio" | "anfiteatro" | "outro";
  building: string;
  faculty: "FE" | null;
  equipment: string[];
}[] = [
  { name: "Anfiteatro A", capacity: 120, kind: "anfiteatro", building: "Edifício Central", faculty: null, equipment: ["projector", "som", "ar_condicionado", "acessivel"] },
  { name: "Anfiteatro B", capacity: 150, kind: "anfiteatro", building: "Edifício Central", faculty: null, equipment: ["projector", "som", "acessivel"] },
  { name: "Lab. Informática 1", capacity: 24, kind: "laboratorio", building: "Bloco D", faculty: "FE", equipment: ["computadores", "projector", "ar_condicionado"] },
  { name: "Lab. Informática 2", capacity: 24, kind: "laboratorio", building: "Bloco D", faculty: "FE", equipment: ["computadores", "quadro_interactivo"] },
  { name: "Sala B-12", capacity: 40, kind: "sala", building: "Bloco B", faculty: null, equipment: ["projector", "acessivel"] },
  { name: "Sala B-14", capacity: 35, kind: "sala", building: "Bloco B", faculty: null, equipment: ["projector"] },
  { name: "Sala D-2", capacity: 30, kind: "sala", building: "Bloco D", faculty: "FE", equipment: [] },
  { name: "Sala de Reuniões C-3", capacity: 8, kind: "outro", building: "Bloco C", faculty: null, equipment: ["projector", "ar_condicionado"] },
];

/**
 * Brings an existing demo university up to date: adds missing demo staff and
 * gives the demo rooms (carried over from the old free-text rooms) their
 * seats, building and faculty. Returns how many staff were added.
 */
export async function topUpDemo(db: DB) {
  const { and, eq, inArray } = await import("drizzle-orm");
  const [inst] = await db.select({ id: s.institutions.id }).from(s.institutions).where(eq(s.institutions.slug, "palanca"));
  if (!inst) return 0;
  const present = await db
    .select({ email: s.users.email })
    .from(s.users)
    .where(and(eq(s.users.tenantId, inst.id), inArray(s.users.email, LATER_DEMO_STAFF.map((u) => u.email))));
  const { isNull, sql } = await import("drizzle-orm");
  const [fe] = await db.select({ id: s.faculties.id }).from(s.faculties).where(and(eq(s.faculties.tenantId, inst.id), eq(s.faculties.code, "FE")));
  for (const r of DEMO_ROOMS) {
    const details = { kind: r.kind, building: r.building, facultyId: r.faculty && fe ? fe.id : null };
    const [found] = await db.select({ id: s.rooms.id }).from(s.rooms).where(and(eq(s.rooms.tenantId, inst.id), sql`lower(${s.rooms.name}) = lower(${r.name})`));
    if (!found) await db.insert(s.rooms).values({ tenantId: inst.id, name: r.name, capacity: r.capacity, equipment: r.equipment, ...details });
    else {
      await db.update(s.rooms).set({ capacity: r.capacity }).where(and(eq(s.rooms.id, found.id), isNull(s.rooms.capacity)));
      // Only rooms nobody has described yet (no building, no equipment given).
      await db.update(s.rooms).set(details).where(and(eq(s.rooms.id, found.id), isNull(s.rooms.building)));
      await db.update(s.rooms).set({ equipment: r.equipment }).where(and(eq(s.rooms.id, found.id), sql`cardinality(${s.rooms.equipment}) = 0`));
    }
  }
  const missing = LATER_DEMO_STAFF.filter((u) => !present.some((p) => p.email === u.email));
  if (missing.length === 0) return 0;
  const passwordHash = await hashPassword(DEMO_PASSWORD);
  await db.insert(s.users).values(missing.map((u) => ({ ...u, tenantId: inst.id, passwordHash })));
  return missing.length;
}

/** Small deterministic PRNG so the demo looks the same on every machine. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

export async function seed(db: DB) {
  const rand = rng(244);
  const pick = (min: number, max: number) => Math.round(min + rand() * (max - min));
  const password = await hashPassword(DEMO_PASSWORD);

  const [inst] = await db
    .insert(s.institutions)
    .values({
      slug: "palanca",
      name: "Universidade Palanca",
      shortName: "UniPalanca",
      nif: "5417000000",
      email: "secretaria@unipalanca.test",
      emailDomain: "unipalanca.test",
      phone: "+244222000000",
      settings: {
        pautaVisibility: "numero",
        paymentReminderDays: 10,
        lateFeePercent: 10,
        lateFeeFrom: "2026-10-01",
        attendanceMinPercent: 75,
        attendanceWarningPercent: 85,
        attendanceLatesPerAbsence: 3,
        attendanceEditDays: 7,
        recursoFeeCents: 2_500_00,
        especialFeeCents: 2_000_00,
        // A made-up bank (code 9999, which no Angolan bank uses); the IBANs pass the mod-97 check.
        bankAccounts: [
          { bank: "Banco Exemplo", iban: "AO06999900010001234567861", holder: "Universidade Palanca" },
          { bank: "Banco Exemplo", iban: "AO06999900020007654321077", holder: "Universidade Palanca · Propinas" },
        ],
      },
      province: "Luanda",
      municipality: "Talatona",
      address: "Via S8, Talatona",
    })
    .returning();
  const tenantId = inst.id;

  // The documents students may ask for. Emolumentos, in cêntimos: declarations 1 500 Kz, the certificate 5 000 Kz.
  const DEMO_FEES: Record<string, number> = { declaracao_matricula: 150_000, declaracao_frequencia: 150_000, certificado_notas: 500_000 };
  await db.insert(s.documentTypes).values([
    ...DEFAULT_DOCUMENT_TYPES.map((d, i) => ({ tenantId, ...d, feeCents: DEMO_FEES[d.code] ?? 0, position: i + 1 })),
    // One with the university's own text, as an administrator would add it.
    {
      tenantId,
      code: "declaracao_bolsa",
      label: "Declaração para bolsa de estudo",
      hint: "Para candidaturas a bolsas: confirma a matrícula e o curso, sem notas.",
      days: 5,
      feeCents: 0,
      model: "texto" as const,
      body:
        "Para efeitos de candidatura a bolsa de estudo, declara-se que {nome}, portador(a) do Bilhete de Identidade n.º {bi}, estudante n.º {numero}, está matriculado(a) no {ano} ano do curso de {grau} em {curso}, da {faculdade}, no ano lectivo {ano_lectivo}, em regime {regime}.\n\nA {universidade} não atribui ao(à) estudante qualquer bolsa ou isenção de propinas no presente ano lectivo.",
      requestable: true,
      position: DEFAULT_DOCUMENT_TYPES.length + 1,
    },
  ]);

  const [scheme] = await db
    .insert(s.gradingSchemes)
    .values({ tenantId, name: "Regulamento geral de avaliação", ...DEFAULT_RULES, isDefault: true })
    .returning();

  /* Structure */
  const [fe, fceg] = await db
    .insert(s.faculties)
    .values([
      { tenantId, code: "FE", name: "Faculdade de Engenharia" },
      { tenantId, code: "FCEG", name: "Faculdade de Ciências Económicas e Gestão" },
    ])
    .returning();
  const [dei, dma] = await db
    .insert(s.departments)
    .values([
      { tenantId, facultyId: fe.id, code: "DEI", name: "Departamento de Engenharia Informática" },
      { tenantId, facultyId: fe.id, code: "DMA", name: "Departamento de Matemática Aplicada" },
      { tenantId, facultyId: fceg.id, code: "DGE", name: "Departamento de Gestão" },
    ])
    .returning();
  const [ei] = await db
    .insert(s.courses)
    .values({ tenantId, departmentId: dei.id, code: "EI", name: "Engenharia Informática", durationYears: 5 })
    .returning();

  const [ay25, ay26] = await db
    .insert(s.academicYears)
    .values([
      { tenantId, label: "2025/2026", startsOn: "2025-10-06", endsOn: "2026-07-31" },
      { tenantId, label: "2026/2027", startsOn: "2026-10-05", endsOn: "2027-07-30", isCurrent: true },
    ])
    .returning();
  const [s25a, s25b, s26a] = await db
    .insert(s.semesters)
    .values([
      { tenantId, academicYearId: ay25.id, number: 1, label: "1.º Semestre", startsOn: "2025-10-06", endsOn: "2026-02-27" },
      { tenantId, academicYearId: ay25.id, number: 2, label: "2.º Semestre", startsOn: "2026-03-09", endsOn: "2026-07-31" },
      { tenantId, academicYearId: ay26.id, number: 1, label: "1.º Semestre", startsOn: "2026-10-05", endsOn: "2027-02-26", isCurrent: true },
      { tenantId, academicYearId: ay26.id, number: 2, label: "2.º Semestre", startsOn: "2027-03-08", endsOn: "2027-07-30" },
    ])
    .returning();

  /* Fee plans — propina 48 500 Kz/mês, 10 prestações (Outubro a Julho) */
  await db.insert(s.feePlans).values([
    { tenantId, courseId: ei.id, academicYearId: ay25.id, enrollmentFeeCents: 35_000_00, monthlyFeeCents: 48_500_00, firstMonth: "2025-10" },
    { tenantId, courseId: ei.id, academicYearId: ay26.id, enrollmentFeeCents: 25_000_00, monthlyFeeCents: 48_500_00, firstMonth: "2026-10" },
  ]);

  const curriculum: [code: string, name: string, year: number, sem: number, credits: number][] = [
    ["EI101", "Matemática", 1, 1, 6],
    ["EI102", "Programação", 1, 1, 6],
    ["EI103", "Álgebra Linear", 1, 1, 5],
    ["EI104", "Introdução à Engenharia Informática", 1, 1, 4],
    ["EI105", "Inglês Técnico I", 1, 1, 3],
    ["EI106", "Estatística", 1, 2, 5],
    ["EI107", "Programação Orientada a Objectos", 1, 2, 6],
    ["EI108", "Arquitectura de Computadores", 1, 2, 6],
    ["EI109", "Física Geral", 1, 2, 5],
    ["EI110", "Inglês Técnico II", 1, 2, 3],
    ["EI201", "Estruturas de Dados e Algoritmos", 2, 1, 6],
    ["EI202", "Bases de Dados I", 2, 1, 6],
    ["EI203", "Sistemas Operativos", 2, 1, 6],
    ["EI204", "Matemática Discreta", 2, 1, 5],
    ["EI205", "Métodos Numéricos", 2, 1, 5],
    ["EI206", "Redes de Computadores", 2, 2, 6],
    ["EI207", "Engenharia de Software I", 2, 2, 6],
    ["EI208", "Bases de Dados II", 2, 2, 6],
    ["EI209", "Probabilidades", 2, 2, 5],
    ["EI210", "Programação Web", 2, 2, 5],
  ];
  const disciplines = await db
    .insert(s.disciplines)
    .values(
      curriculum.map(([code, name, yearOfStudy, semesterNumber, credits]) => ({
        tenantId,
        courseId: ei.id,
        code,
        name,
        yearOfStudy,
        semesterNumber,
        credits,
        workloadHours: credits * 12,
      })),
    )
    .returning();
  const disc = (code: string) => disciplines.find((d) => d.code === code)!;
  // Precedências: what must be done (or being done) first.
  const precedences: [code: string, requires: string][] = [
    ["EI107", "EI102"], // POO ← Programação
    ["EI201", "EI102"], // Estruturas de Dados ← Programação
    ["EI201", "EI107"], //                    ← POO
    ["EI208", "EI202"], // Bases de Dados II ← I
    ["EI209", "EI106"], // Probabilidades ← Estatística
  ];
  await db
    .insert(s.disciplinePrecedences)
    .values(precedences.map(([code, requires]) => ({ tenantId, disciplineId: disc(code).id, requiresId: disc(requires).id })));

  const [cg25, cg26] = await db
    .insert(s.classGroups)
    .values([
      { tenantId, courseId: ei.id, academicYearId: ay25.id, yearOfStudy: 1, code: "EI1-M1", shift: "manha" },
      { tenantId, courseId: ei.id, academicYearId: ay26.id, yearOfStudy: 2, code: "EI2-M1", shift: "manha" },
    ])
    .returning();

  /* People */
  const staff = await db
    .insert(s.users)
    .values([
      { tenantId, email: "docente@unipalanca.test", fullName: "Mateus Kiala", role: "lecturer", phone: "+244923100200", passwordHash: password },
      { tenantId, email: "isabel.cassoma@unipalanca.test", fullName: "Isabel Cassoma", role: "lecturer", phone: "+244923100201", passwordHash: password },
      { tenantId, email: "joaquim.lutonda@unipalanca.test", fullName: "Joaquim Lutonda", role: "lecturer", phone: "+244923100202", passwordHash: password },
      { tenantId, email: "academico@unipalanca.test", fullName: "Teresa Neto", role: "academic_admin", phone: "+244923100300", passwordHash: password },
      // Head of the Tesouraria: may also reverse payments and cancel charges.
      { tenantId, email: "tesouraria@unipalanca.test", fullName: "Nelson Capita", role: "finance", phone: "+244923100400", passwordHash: password, grants: ["pagamentos.anular", "facturas.anular"] },
      { tenantId, email: "admin@unipalanca.test", fullName: "Domingos Ndala", role: "institution_admin", phone: "+244923100500", passwordHash: password, biNumber: "001234567LA039" },
    ])
    .returning();
  const lecturers = await db
    .insert(s.lecturers)
    .values([
      { tenantId, userId: staff[0].id, staffNumber: "D0142", departmentId: dei.id, academicTitle: "Prof. Doutor" },
      { tenantId, userId: staff[1].id, staffNumber: "D0087", departmentId: dma.id, academicTitle: "Mestre" },
      { tenantId, userId: staff[2].id, staffNumber: "D0113", departmentId: dei.id, academicTitle: "Prof. Doutor" },
    ])
    .returning();
  const [kiala, cassoma, lutonda] = lecturers;

  const studentPeople = [
    ["Edvânia Manuel Sebastião", "estudante@unipalanca.test", "F", "Kilamba Kiaxi", "Golfe 2"],
    ["Adilson Tomás Cabral", "adilson.cabral@unipalanca.test", "M", "Viana", "Zango 3"],
    ["Beatriz Lemos Quintas", "beatriz.quintas@unipalanca.test", "F", "Belas", "Benfica"],
    ["Celso Nzinga Mbala", "celso.mbala@unipalanca.test", "M", "Cazenga", "Hoji ya Henda"],
    ["Délcia Afonso Pedro", "delcia.pedro@unipalanca.test", "F", "Talatona", "Camama"],
    ["Elias Bumba Ngola", "elias.ngola@unipalanca.test", "M", "Luanda", "Maianga"],
    ["Fátima Chilombo Sapalo", "fatima.sapalo@unipalanca.test", "F", "Cacuaco", "Kicolo"],
    ["Gervásio Mendes Kapinga", "gervasio.kapinga@unipalanca.test", "M", "Luanda", "Rangel"],
    ["Helena Tchissola Cambuta", "helena.cambuta@unipalanca.test", "F", "Belas", "Futungo"],
    ["Ivandro Ndala Fernandes", "ivandro.fernandes@unipalanca.test", "M", "Viana", "Vila de Viana"],
    ["Júlia Massoxi Bento", "julia.bento@unipalanca.test", "F", "Kilamba Kiaxi", "Palanca"],
    ["Kelson António Dias", "kelson.dias@unipalanca.test", "M", "Talatona", "Morro Bento"],
  ] as const;
  const studentUsers = await db
    .insert(s.users)
    .values(
      studentPeople.map(([fullName, email, gender, municipality, neighbourhood], i) => ({
        tenantId,
        email,
        fullName,
        role: "student" as const,
        gender,
        phone: `+2449${String(23400100 + i * 731).padStart(8, "0")}`,
        biNumber: `00${String(4512300 + i * 977).padStart(7, "0")}LA0${String(30 + i).padStart(2, "0")}`,
        birthDate: `${2004 + (i % 3)}-0${(i % 9) + 1}-1${i % 9}`,
        province: "Luanda",
        municipality,
        neighbourhood,
        street: i === 0 ? "Rua 12, Casa 34" : null,
        passwordHash: password,
      })),
    )
    .returning();
  const students = await db
    .insert(s.students)
    .values(
      studentUsers.map((u, i) => ({
        tenantId,
        userId: u.id,
        studentNumber: `2025${String(147 + i * 13).padStart(4, "0")}`,
        courseId: ei.id,
        classGroupId: cg26.id,
        currentYearOfStudy: 2,
        regime: "regular" as const,
        status: "matriculado" as const,
        admissionYear: 2025,
      })),
    )
    .returning();
  const me = students[0];

  await db.insert(s.enrollments).values(
    students.flatMap((st) => [
      { tenantId, studentId: st.id, academicYearId: ay25.id, yearOfStudy: 1, status: "concluido" as const },
      { tenantId, studentId: st.id, academicYearId: ay26.id, yearOfStudy: 2, status: "matriculado" as const },
    ]),
  );

  /* Offerings */
  const offeringPlan: [code: string, semesterId: string, classGroupId: string, lecturerId: string][] = [
    ...["EI101", "EI102", "EI103", "EI104", "EI105"].map(
      (c, i) => [c, s25a.id, cg25.id, lecturers[i % 3].id] as [string, string, string, string],
    ),
    ...["EI106", "EI107", "EI108", "EI109", "EI110"].map(
      (c, i) => [c, s25b.id, cg25.id, lecturers[(i + 1) % 3].id] as [string, string, string, string],
    ),
    ["EI201", s26a.id, cg26.id, lutonda.id],
    ["EI202", s26a.id, cg26.id, kiala.id],
    ["EI203", s26a.id, cg26.id, kiala.id],
    ["EI204", s26a.id, cg26.id, kiala.id],
    ["EI205", s26a.id, cg26.id, cassoma.id],
  ];
  const offerings = await db
    .insert(s.offerings)
    .values(
      offeringPlan.map(([code, semesterId, classGroupId, lecturerId]) => ({
        tenantId,
        disciplineId: disc(code).id,
        semesterId,
        classGroupId,
        lecturerId,
      })),
    )
    .returning();
  const offeringByCode = new Map(offeringPlan.map(([code], i) => [code, offerings[i]]));

  await db.insert(s.offeringEnrollments).values(
    offerings.flatMap((o) => students.map((st) => ({ tenantId, offeringId: o.id, studentId: st.id }))),
  );

  /* 2026/2027 first-year intake: turmas ready, no students yet (the Secretaria registers them). */
  const intake = await db
    .insert(s.classGroups)
    .values([
      { tenantId, courseId: ei.id, academicYearId: ay26.id, yearOfStudy: 1, code: "EI1-M1", shift: "manha" },
      { tenantId, courseId: ei.id, academicYearId: ay26.id, yearOfStudy: 1, code: "EI1-N1", shift: "noite", regime: "pos_laboral" },
    ])
    .returning();
  const intakeOfferings = await db
    .insert(s.offerings)
    .values(
      intake.flatMap((cg) =>
        ["EI101", "EI102", "EI103", "EI104", "EI105"].map((code, i) => ({
          tenantId,
          disciplineId: disc(code).id,
          semesterId: s26a.id,
          classGroupId: cg.id,
          lecturerId: lecturers[(i + 1) % 3].id,
        })),
      ),
    )
    .returning();
  // Empty pautas, so lecturers see them as soon as students enrol.
  await db.insert(s.gradeSheets).values(
    intakeOfferings.map((o) => ({ tenantId, offeringId: o.id, epoch: "normal" as const, status: "rascunho" as const, gradingSchemeId: scheme.id })),
  );

  /* Grades: pautas in every stage of the workflow */
  const academic = staff[3];
  const myGrades: Record<string, [number, number]> = {
    EI101: [14, 15], // Matemática → 15 Aprovado
    EI102: [16, 13], // Programação → 15 Aprovado
    EI103: [12, 11],
    EI104: [15, 16],
    EI105: [13, 14],
    EI106: [9, 8], // Estatística → 9 Reprovado
    EI107: [15, 14],
    EI108: [11, 12],
    EI109: [10, 11],
    EI110: [16, 15],
    EI201: [15, 14],
    EI202: [13, 12],
    EI203: [12, 13],
  };

  type Stage = "publicada" | "validada" | "submetida" | "rascunho_parcial" | "rascunho_vazio";
  const stageFor = (code: string): Stage =>
    code.startsWith("EI1") || code === "EI201"
      ? "publicada"
      : code === "EI202"
        ? "validada"
        : code === "EI203"
          ? "submetida"
          : code === "EI204"
            ? "rascunho_parcial"
            : "rascunho_vazio";

  for (const [code, offering] of offeringByCode) {
    const stage = stageFor(code);
    const past = code.startsWith("EI1");
    const sem = offering.semesterId === s25a.id ? "2026-02" : offering.semesterId === s25b.id ? "2026-07" : "2026-11";
    const at = (day: number) => new Date(`${sem}-${String(day).padStart(2, "0")}T10:00:00+01:00`);
    const lecturerUser = staff[lecturers.findIndex((l) => l.id === offering.lecturerId)];

    const status =
      stage === "rascunho_parcial" || stage === "rascunho_vazio" ? ("rascunho" as const) : stage;
    const [sheet] = await db
      .insert(s.gradeSheets)
      .values({
        tenantId,
        offeringId: offering.id,
        epoch: "normal",
        status,
        gradingSchemeId: scheme.id,
        submittedBy: status !== "rascunho" ? lecturerUser.id : null,
        submittedAt: status !== "rascunho" ? at(past ? 14 : 20) : null,
        validatedBy: status === "validada" || status === "publicada" ? academic.id : null,
        validatedAt: status === "validada" || status === "publicada" ? at(past ? 18 : 24) : null,
        publishedBy: status === "publicada" ? academic.id : null,
        publishedAt: status === "publicada" ? at(past ? 20 : 26) : null,
        rulesSnapshot: status === "validada" || status === "publicada" ? { name: scheme.name, rules: DEFAULT_RULES } : null,
      })
      .returning();

    if (stage === "rascunho_vazio") continue;

    const rows = students.map((st, i) => {
      const mine = i === 0 ? myGrades[code] : undefined;
      const continuous = mine ? mine[0] : pick(7, 18);
      const hasExam = stage !== "rascunho_parcial";
      const exam = hasExam ? (mine ? mine[1] : Math.min(20, Math.max(4, continuous + pick(-4, 3)))) : null;
      const outcome = computeOutcome({ continuous, exam }, DEFAULT_RULES);
      return {
        tenantId,
        gradeSheetId: sheet.id,
        studentId: st.id,
        continuous: stage === "rascunho_parcial" && i > 7 ? null : continuous,
        exam,
        final: outcome.final,
        result: stage === "rascunho_parcial" && i > 7 ? ("pendente" as const) : outcome.result,
        updatedBy: lecturerUser.id,
        updatedAt: at(10),
      };
    });
    const inserted = await db.insert(s.grades).values(rows).returning();

    await db.insert(s.gradeAuditLog).values([
      ...inserted.flatMap((g) => [
        ...(g.continuous !== null
          ? [{ tenantId, gradeSheetId: sheet.id, gradeId: g.id, action: "lancamento" as const, field: "continuous", newValue: String(g.continuous), actorUserId: lecturerUser.id, createdAt: at(8) }]
          : []),
        ...(g.exam !== null
          ? [{ tenantId, gradeSheetId: sheet.id, gradeId: g.id, action: "lancamento" as const, field: "exam", newValue: String(g.exam), actorUserId: lecturerUser.id, createdAt: at(10) }]
          : []),
      ]),
      ...(status !== "rascunho"
        ? [{ tenantId, gradeSheetId: sheet.id, action: "submissao" as const, actorUserId: lecturerUser.id, createdAt: at(past ? 14 : 20) }]
        : []),
      ...(status === "validada" || status === "publicada"
        ? [{ tenantId, gradeSheetId: sheet.id, action: "validacao" as const, actorUserId: academic.id, createdAt: at(past ? 18 : 24) }]
        : []),
      ...(status === "publicada"
        ? [{ tenantId, gradeSheetId: sheet.id, action: "publicacao" as const, actorUserId: academic.id, createdAt: at(past ? 20 : 26) }]
        : []),
    ]);
  }

  /* Rooms, timetable, exams, attendance for the current semester */
  const roomRows = await db
    .insert(s.rooms)
    .values(
      DEMO_ROOMS.map((r) => ({ tenantId, name: r.name, capacity: r.capacity, kind: r.kind, building: r.building, facultyId: r.faculty ? fe.id : null, equipment: r.equipment })),
    )
    .returning();
  const room = (name: string) => roomRows.find((r) => r.name === name)!.id;
  // Mateus Kiala does research on Friday afternoons.
  await db.insert(s.lecturerUnavailability).values({ tenantId, lecturerId: kiala.id, weekday: 5, startsAt: "14:00", endsAt: "18:00", note: "Investigação", createdBy: staff[0].id });

  const current = ["EI201", "EI202", "EI203", "EI204", "EI205"].map((c) => offeringByCode.get(c)!);
  const slots: [number, string, string, string, "teorica" | "pratica"][] = [
    [1, "08:00", "09:30", "Sala B-12", "teorica"],
    [1, "09:45", "11:15", "Lab. Informática 2", "pratica"],
    [2, "08:00", "09:30", "Sala B-14", "teorica"],
    [2, "09:45", "11:15", "Sala B-12", "teorica"],
    [3, "08:00", "09:30", "Lab. Informática 1", "pratica"],
    [3, "11:30", "13:00", "Anfiteatro A", "teorica"],
    [4, "08:00", "09:30", "Sala B-12", "teorica"],
    [4, "09:45", "11:15", "Lab. Informática 2", "pratica"],
    [5, "08:00", "09:30", "Sala B-14", "teorica"],
    [5, "09:45", "11:15", "Anfiteatro A", "teorica"],
  ];
  const timetable = await db
    .insert(s.scheduleEntries)
    .values(
    slots.map(([weekday, startsAt, endsAt, roomName, kind], i) => ({
      tenantId,
      offeringId: current[i % current.length].id,
      weekday,
      startsAt,
      endsAt,
      roomId: room(roomName),
      kind,
    })),
    )
    .returning();

  const exams = await db
    .insert(s.examSessions)
    .values(
    [
      ["EI204", "2026-12-11T09:00:00+01:00", "Anfiteatro A"],
      ["EI205", "2026-12-16T09:00:00+01:00", "Sala B-14"],
      ["EI203", "2027-01-26T08:30:00+01:00", "Anfiteatro A"],
      ["EI202", "2027-01-29T08:30:00+01:00", "Lab. Informática 1"],
      ["EI201", "2027-02-03T08:30:00+01:00", "Anfiteatro B"],
    ].map(([code, startsAt, roomName]) => ({
      tenantId,
      offeringId: offeringByCode.get(code)!.id,
      // December's are the semester's tests (frequências); the exam epoch starts in late January.
      kind: startsAt < "2027" ? ("frequencia" as const) : ("exame" as const),
      startsAt: new Date(startsAt),
      roomId: room(roomName),
    })),
    )
    .returning();
  // Isabel Cassoma helps watch over the first frequência, in the big anfiteatro.
  await db.insert(s.examInvigilators).values({ tenantId, examId: exams[0].id, userId: cassoma.userId, assignedBy: staff[0].id });

  // The year's days without lessons: national holidays and the Christmas
  // break. Lessons and tests are never on them (the demo's are all earlier).
  await db.insert(s.teachingBreaks).values(
    (
      [
        ["2026-12-21", "2027-01-01", "Férias de Natal e Ano Novo", "pausa"],
        ["2026-12-25", "2026-12-25", "Dia de Natal e da Família", "feriado"],
        ["2027-01-01", "2027-01-01", "Dia do Ano Novo", "feriado"],
        ["2027-02-04", "2027-02-04", "Dia do Início da Luta Armada de Libertação Nacional", "feriado"],
        ["2027-02-09", "2027-02-09", "Carnaval", "feriado"],
        ["2027-03-08", "2027-03-08", "Dia Internacional da Mulher", "feriado"],
        ["2027-03-23", "2027-03-23", "Dia da Libertação da África Austral", "feriado"],
        ["2027-03-26", "2027-03-26", "Sexta-feira Santa", "feriado"],
      ] as const
    ).map(([startsOn, endsOn, label, kind]) => ({ tenantId, startsOn, endsOn, label, kind, createdBy: staff[0].id })),
  );
  // Mateus Kiala won't give Tuesday's Matemática Discreta lesson on 08/12.
  const discreta = timetable.find((x) => x.offeringId === offeringByCode.get("EI204")!.id && x.weekday === 2)!;
  await db.insert(s.lessonCancellations).values({
    tenantId,
    offeringId: discreta.offeringId,
    scheduleEntryId: discreta.id,
    onDate: "2026-12-08",
    reason: "o docente participa num júri de provas de mestrado",
    cancelledBy: kiala.userId,
  });

  // Eight weeks of submitted roll calls, one lesson a week per discipline (its
  // first timetable slot). Later lessons are left for the docente to record.
  const attendance: (typeof s.attendanceRecords.$inferInsert)[] = [];
  for (const [i, offering] of current.entries()) {
    const slot = timetable[i];
    const lecturerUser = staff[lecturers.findIndex((l) => l.id === offering.lecturerId)];
    for (let week = 0; week < 8; week++) {
      const d = new Date(Date.UTC(2026, 9, 5 + slot.weekday - 1 + week * 7));
      const date = d.toISOString().slice(0, 10);
      const ends = new Date(`${date}T${slot.endsAt}+01:00`);
      const [lesson] = await db
        .insert(s.attendanceSessions)
        .values({
          tenantId,
          offeringId: offering.id,
          scheduleEntryId: slot.id,
          sessionDate: date,
          startsAt: slot.startsAt,
          endsAt: slot.endsAt,
          kind: slot.kind,
          topic: `Aula ${week + 1}`,
          status: "submetida",
          createdBy: lecturerUser.id,
          createdAt: ends,
          updatedBy: lecturerUser.id,
          updatedAt: ends,
          submittedBy: lecturerUser.id,
          submittedAt: ends,
        })
        .returning();
      await db.insert(s.attendanceAuditLog).values([
        { tenantId, sessionId: lesson.id, action: "criacao", actorUserId: lecturerUser.id, createdAt: ends },
        { tenantId, sessionId: lesson.id, action: "submissao", actorUserId: lecturerUser.id, createdAt: ends },
      ]);
      for (const st of students) {
        const r = rand();
        const status = r < 0.82 ? "presente" : r < 0.86 ? "atraso" : r < 0.95 ? "falta" : "justificada";
        attendance.push({
          tenantId,
          sessionId: lesson.id,
          offeringId: offering.id,
          studentId: st.id,
          sessionDate: date,
          status: st.id === me.id && i === 2 && week % 3 === 0 ? "falta" : status,
          recordedBy: lecturerUser.id,
          recordedAt: ends,
          updatedBy: lecturerUser.id,
          updatedAt: ends,
        });
      }
    }
  }
  const marks = await db.insert(s.attendanceRecords).values(attendance).returning();

  // The demo student has asked for the latest absence in EI203 to be justified.
  const latestAbsence = marks
    .filter((m) => m.studentId === me.id && m.offeringId === current[2].id && m.status === "falta")
    .sort((a, b) => b.sessionDate.localeCompare(a.sessionDate))[0];
  if (latestAbsence) {
    await db.insert(s.absenceJustifications).values({
      tenantId,
      recordId: latestAbsence.id,
      studentId: me.id,
      reason: "Consulta médica no Hospital Josina Machel; levo a declaração à Secretaria.",
      requestedAt: new Date(`${latestAbsence.sessionDate}T18:00:00+01:00`),
    });
  }
  // Warnings for the demo marks, as a submission would have sent them.
  const { refreshAlerts } = await import("@/lib/dal/attendance");
  const { attendancePolicy } = await import("@/lib/attendance");
  for (const offering of current) await refreshAlerts(db, tenantId, offering.id, attendancePolicy(inst.settings));

  // Pautas already submitted carry the exclusions for absences their submission worked out.
  const { absenceExclusions } = await import("@/lib/dal/attendance");
  const { and, eq, inArray } = await import("drizzle-orm");
  for (const offering of current) {
    const excluded = await absenceExclusions(db, tenantId, offering.id);
    if (!excluded.size) continue;
    const affected = await db
      .select({ grade: s.grades })
      .from(s.grades)
      .innerJoin(s.gradeSheets, eq(s.gradeSheets.id, s.grades.gradeSheetId))
      .where(
        and(
          eq(s.gradeSheets.offeringId, offering.id),
          inArray(s.gradeSheets.status, ["submetida", "validada", "publicada"]),
          inArray(s.grades.studentId, [...excluded.keys()]),
        ),
      );
    for (const { grade: g } of affected) {
      const o = computeOutcome({ ...g, excludedForAbsence: true }, DEFAULT_RULES);
      await db.update(s.grades).set({ excludedForAbsence: true, final: o.final, result: o.result }).where(eq(s.grades.id, g.id));
    }
  }

  /* Finance — propina 48 500 Kz/mês */
  const PROPINA = 48_500_00;
  const months = [
    ["2025-10", "Outubro"], ["2025-11", "Novembro"], ["2025-12", "Dezembro"], ["2026-01", "Janeiro"],
    ["2026-02", "Fevereiro"], ["2026-03", "Março"], ["2026-04", "Abril"], ["2026-05", "Maio"],
    ["2026-06", "Junho"], ["2026-07", "Julho"], ["2026-10", "Outubro"], ["2026-11", "Novembro"],
    ["2026-12", "Dezembro"], ["2027-01", "Janeiro"],
  ] as const;
  let receipt = 1040;
  const lastReceipt = new Map<number, number>(); // year → highest receipt number used
  // Each year's charges are issued with its matrícula, on 1 September (the Tesouraria's year-on-year comparison reads this).
  const issued = { [ay25.id]: new Date("2025-09-01T09:00:00+01:00"), [ay26.id]: new Date("2026-09-01T09:00:00+01:00") };
  for (const [i, st] of students.entries()) {
    const invoiceValues: (typeof s.invoices.$inferInsert)[] = [
      { tenantId, studentId: st.id, academicYearId: ay25.id, kind: "matricula", description: "Matrícula 2025/2026", reference: `M25${String(i).padStart(4, "0")}`, amountCents: 35_000_00, dueDate: "2025-09-30", status: "paga", createdAt: issued[ay25.id] },
      { tenantId, studentId: st.id, academicYearId: ay26.id, kind: "inscricao", description: "Confirmação de matrícula 2026/2027", reference: `C26${String(i).padStart(4, "0")}`, amountCents: 25_000_00, dueDate: "2026-09-30", status: "paga", createdAt: issued[ay26.id] },
      ...months.map(([ym, label]) => ({
        tenantId,
        studentId: st.id,
        academicYearId: ym < "2026-09" ? ay25.id : ay26.id,
        kind: "propina" as const,
        description: `Propina — ${label} ${ym.slice(0, 4)}`,
        reference: `P${ym.replace("-", "")}${String(i).padStart(4, "0")}`,
        amountCents: PROPINA,
        dueDate: `${ym}-10`,
        status: (ym <= "2026-10" ? "paga" : "pendente") as "paga" | "pendente",
        createdAt: issued[ym < "2026-09" ? ay25.id : ay26.id],
      })),
    ];
    const invoices = await db.insert(s.invoices).values(invoiceValues).returning();
    const methods = ["multicaixa_express", "referencia_multicaixa", "transferencia", "tpa"] as const;
    const paymentRows = invoices
      .filter((inv) => inv.status === "paga")
      .map((inv, j) => {
        const year = Number(inv.dueDate.slice(0, 4));
        const n = receipt++;
        lastReceipt.set(year, Math.max(lastReceipt.get(year) ?? 0, n));
        const paidAt = new Date(`${inv.dueDate}T${String(9 + (j % 8)).padStart(2, "0")}:15:00+01:00`);
        return {
          tenantId,
          studentId: st.id,
          invoiceId: inv.id,
          amountCents: inv.amountCents,
          method: methods[(i + j) % methods.length],
          transactionRef: `TX${inv.reference}`,
          receiptNumber: formatReceiptNumber(year, n),
          paidAt,
          recordedAt: paidAt,
        };
      });
    await db.insert(s.payments).values(paymentRows);
  }
  // New receipts continue each year's numbering.
  await db
    .insert(s.receiptCounters)
    .values([...lastReceipt].map(([year, lastValue]) => ({ tenantId, year, lastValue })));

  /* Notifications & documents for the demo student */
  const meUser = studentUsers[0];
  await db.insert(s.notifications).values([
    { tenantId, userId: meUser.id, kind: "notas", title: "Notas publicadas: Estruturas de Dados e Algoritmos", body: "A pauta de Estruturas de Dados e Algoritmos — época normal já está disponível.", href: "/estudante/notas", createdAt: new Date("2026-11-26T10:00:00+01:00") },
    { tenantId, userId: meUser.id, kind: "financeiro", title: "Propina de Novembro em atraso", body: "A propina de Novembro venceu a 10/11/2026. Regularize para evitar a multa de 10%.", href: "/estudante/propinas", createdAt: new Date("2026-11-12T08:00:00+01:00") },
    { tenantId, userId: meUser.id, kind: "academico", title: "Prova de frequência de Matemática Discreta", body: "Realiza-se a 11/12/2026, às 09:00, no Anfiteatro A.", href: "/estudante/horario", createdAt: new Date("2026-11-20T15:30:00+01:00") },
    { tenantId, userId: meUser.id, kind: "documentos", title: "Declaração de matrícula disponível", body: "Pode descarregar a declaração de matrícula 2026/2027.", href: "/estudante/documentos", readAt: new Date("2026-10-15T12:00:00+01:00"), createdAt: new Date("2026-10-14T11:00:00+01:00") },
  ]);
  // The declaration was issued through the Secretaria's screen: frozen content and a verification code.
  const { buildContent } = await import("@/lib/dal/documents");
  const issuedAt = new Date("2026-10-14T11:00:00+01:00");
  await db.insert(s.academicDocuments).values([
    {
      tenantId,
      studentId: me.id,
      kind: "declaracao_matricula",
      title: "Declaração de matrícula 2026/2027",
      purpose: "candidatura a bolsa de estudo do INAGBE",
      status: "disponivel",
      requestedAt: new Date("2026-10-12T10:00:00+01:00"),
      processedBy: academic.id,
      processedAt: issuedAt,
      issuedBy: academic.id,
      issuedAt,
      verificationCode: randomBytes(8).toString("hex").toUpperCase(),
      content: await buildContent(
        db,
        tenantId,
        me.id,
        { label: "Declaração de matrícula", model: "matricula", body: null },
        "candidatura a bolsa de estudo do INAGBE",
        academic.fullName,
      ),
    },
    {
      tenantId,
      studentId: me.id,
      kind: "certificado_notas",
      title: "Certificado de notas",
      status: "em_processamento",
      requestedAt: new Date("2026-11-28T09:00:00+01:00"),
      processedBy: academic.id,
      processedAt: new Date("2026-12-01T10:30:00+01:00"),
    },
    // Other students' requests waiting at the Secretaria.
    ...students.slice(1, 4).map((st, i) => ({
      tenantId,
      studentId: st.id,
      kind: (["declaracao_frequencia", "declaracao_matricula", "certificado_notas"] as const)[i],
      title: ["Declaração de frequência 2026/2027", "Declaração de matrícula 2026/2027", "Certificado de notas"][i],
      purpose: ["abono de família da entidade empregadora", null, "transferência para outra instituição"][i],
      status: "solicitado" as const,
      requestedAt: new Date(`2026-12-0${i + 1}T${String(8 + i).padStart(2, "0")}:15:00+01:00`),
    })),
  ]);
}
