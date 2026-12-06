import { beforeAll, describe, expect, it } from "vitest";
import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "@/db";
import type { Viewer } from "@/lib/auth";
import { can } from "@/lib/permissions";
import { attendancePolicy } from "@/lib/attendance";
import { especialFeeCents, recursoFeeCents, resitFeeRequired } from "@/lib/recurso-fee";
import { progressionRule } from "@/lib/progression";
import { fullPaymentKinds } from "@/lib/finance";
import {
  AdminError,
  changeRole,
  createStaffUser,
  getInstitution,
  getUserDetail,
  issueAccessCode,
  listActivity,
  listUsers,
  saveInstitution,
  setGrants,
  setScope,
  setUserStatus,
} from "./admin";
import { activateAccount } from "./registration";
import { getSheetDetail, listAllSheets, validateSheet } from "./grade-workflow";
import { getRegistrationContext, listFeePlans, listStudents } from "./registration";
import {
  assignLecturer,
  createAcademicYear,
  createClassGroup,
  generateOfferings,
  getClassGroup,
  removeItem,
  saveCourse,
  saveDepartment,
  saveDiscipline,
  saveFaculty,
  saveSemester,
  setCurrentSemester,
  StructureError,
} from "./structure";

/** Administration and academic structure against the seeded demo university (PGlite in memory). */

let admin: Viewer;
let secretaria: Viewer;
let lecturer: Viewer;

async function viewerFor(email: string): Promise<Viewer> {
  const db = await getDb();
  const [u] = await db.select().from(schema.users).where(eq(schema.users.email, email));
  return {
    userId: u.id,
    tenantId: u.tenantId,
    role: u.role,
    fullName: u.fullName,
    email: u.email,
    grants: u.grants,
    scopeFacultyId: u.scopeFacultyId,
    scopeCourseId: u.scopeCourseId,
  };
}

let bi = 500;
const nextBi = () => `00${String(bi++).padStart(7, "0")}LA090`;

beforeAll(async () => {
  admin = await viewerFor("admin@unipalanca.test");
  secretaria = await viewerFor("academico@unipalanca.test");
  lecturer = await viewerFor("docente@unipalanca.test");
});

describe("staff accounts", () => {
  it("creates a lecturer who activates with the code and email", async () => {
    const bi = nextBi();
    const created = await createStaffUser(admin, {
      fullName: "Marta Kalunga Sousa",
      emailLocal: "Marta.Sousa",
      role: "lecturer",
      phone: "923 555 010",
      biNumber: bi,
      academicTitle: "Mestre",
    });
    expect(created.email).toBe("marta.sousa@unipalanca.test");
    expect(created.staffNumber).toMatch(/^D\d{4}$/);

    const r = await activateAccount("palanca", {
      identifier: created.email,
      biNumber: bi,
      code: created.activationCode,
      password: "docencia-2027",
      passwordConfirm: "docencia-2027",
    });
    expect(r.ok).toBe(true);
    const detail = await getUserDetail(admin, created.userId);
    expect(detail?.activated).toBe(true);
    expect(detail?.lecturer?.academicTitle).toBe("Mestre");
  });

  it("reports every invalid field and refuses duplicates", async () => {
    const err = await createStaffUser(admin, { fullName: "Ana", emailLocal: "docente", role: "reitor", phone: "222", biNumber: "1" }).catch(
      (e) => e,
    );
    expect(err).toBeInstanceOf(AdminError);
    expect(Object.keys(err.fieldErrors).sort()).toEqual(["biNumber", "emailLocal", "fullName", "phone", "role"]);
    expect(err.fieldErrors.emailLocal).toMatch(/em uso/);
  });

  it("only the administrator manages users", async () => {
    await expect(listUsers(secretaria)).rejects.toThrow(AdminError);
    await expect(createStaffUser(secretaria, { fullName: "X Y", emailLocal: "x.y", role: "institution_admin", phone: "", biNumber: nextBi() })).rejects.toThrow(
      /permissão/,
    );
  });
});

describe("roles and permissions", () => {
  it("grants a lecturer the right to validate pautas, and takes it back", async () => {
    expect(can(lecturer, "pautas.validar")).toBe(false);
    await setGrants(admin, lecturer.userId, ["pautas.validar", "admin.utilizadores", "nonsense"]);
    const granted = await viewerFor(lecturer.email);
    expect(granted.grants).toEqual(["pautas.validar"]); // admin.utilizadores is never grantable
    expect(can(granted, "pautas.validar")).toBe(true);

    // The grant is honoured by the workflow (state errors, not permission errors).
    const db = await getDb();
    const [sheet] = await db.select({ id: schema.gradeSheets.id }).from(schema.gradeSheets).where(eq(schema.gradeSheets.status, "publicada")).limit(1);
    await expect(validateSheet(granted, sheet.id)).rejects.toThrow(/submetidas/);

    await setGrants(admin, lecturer.userId, []);
    await expect(validateSheet(await viewerFor(lecturer.email), sheet.id)).rejects.toThrow(/Sem permissão/);
  });

  it("changes a role, ends sessions, and protects the last administrator", async () => {
    const db = await getDb();
    const finance = await viewerFor("tesouraria@unipalanca.test");
    await db.insert(schema.sessions).values({ id: "t1", userId: finance.userId, tenantId: finance.tenantId, expiresAt: new Date(Date.now() + 3600_000) });
    await changeRole(admin, finance.userId, "academic_admin");
    expect((await viewerFor(finance.email)).role).toBe("academic_admin");
    expect(await db.select().from(schema.sessions).where(eq(schema.sessions.userId, finance.userId))).toHaveLength(0);

    await expect(changeRole(admin, admin.userId, "lecturer")).rejects.toThrow(/próprio papel/);
    await expect(setUserStatus(admin, admin.userId, "suspenso", "teste")).rejects.toThrow(/própria conta/);
  });

  it("suspends and reactivates an account", async () => {
    const db = await getDb();
    await expect(setUserStatus(admin, lecturer.userId, "suspenso")).rejects.toThrow(/motivo/);
    await setUserStatus(admin, lecturer.userId, "suspenso", "Fim de contrato");
    expect((await listUsers(admin, "suspensos")).rows.map((u) => u.id)).toContain(lecturer.userId);
    await expect(issueAccessCode(admin, lecturer.userId)).rejects.toThrow(/Reactive/);
    await setUserStatus(admin, lecturer.userId, "activo");
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, lecturer.userId));
    expect(u.status).toBe("activo");
  });
});

describe("settings and activity", () => {
  it("validates and saves university settings, logging what changed", async () => {
    const base = {
      name: "Universidade Palanca",
      shortName: "UniPalanca",
      nif: "5417000001",
      email: "geral@unipalanca.ao",
      phone: "+244 222 000 000",
      website: "",
      emailDomain: "unipalanca.test",
      province: "Luanda",
      municipality: "Talatona",
      address: "",
      pautaVisibility: "nome",
      paymentReminderDays: 7,
      lateFeePercent: 10,
      lateFeeFrom: "2026-10-01",
    };
    await expect(saveInstitution(admin, { ...base, emailDomain: "not a domain", nif: "12" })).rejects.toThrow(AdminError);
    // A late fee needs a start date, so old debts aren't all fined at once.
    const noStart = await saveInstitution(admin, { ...base, lateFeeFrom: "" }).catch((e) => e);
    expect(Object.keys(noStart.fieldErrors)).toEqual(["lateFeeFrom"]);
    const changed = await saveInstitution(admin, base);
    expect(changed).toContain("pautaVisibility");
    expect(await saveInstitution(admin, base)).toEqual([]);

    // The attendance policy, saved with the rest and checked for sense.
    const attendance = { minPercent: 70, warningPercent: 80, latesPerAbsence: 2, editDays: 3 };
    const bad = await saveInstitution(admin, { ...base, attendance: { ...attendance, warningPercent: 60 } }).catch((e) => e);
    expect(Object.keys(bad.fieldErrors)).toEqual(["attendanceWarningPercent"]);
    expect(await saveInstitution(admin, { ...base, attendance })).toEqual(
      expect.arrayContaining(["attendanceMinPercent", "attendanceWarningPercent", "attendanceLatesPerAbsence", "attendanceEditDays"]),
    );
    expect(attendancePolicy((await getInstitution(admin)).settings)).toEqual(attendance);
    // Saving without the policy (an older form) leaves it as it was.
    expect(await saveInstitution(admin, base)).toEqual([]);
  });

  it("keeps the university's bank accounts, checked, for students to pay into", async () => {
    const before = await getInstitution(admin);
    expect(before.settings.bankAccounts).toHaveLength(2);
    const base = {
      name: before.name,
      shortName: before.shortName ?? "",
      nif: before.nif ?? "",
      email: before.email ?? "",
      phone: before.phone ?? "",
      website: before.website ?? "",
      emailDomain: before.emailDomain ?? "",
      province: before.province ?? "",
      municipality: before.municipality ?? "",
      address: before.address ?? "",
      pautaVisibility: before.settings.pautaVisibility ?? "numero",
      paymentReminderDays: before.settings.paymentReminderDays ?? 10,
      lateFeePercent: before.settings.lateFeePercent ?? 0,
      lateFeeFrom: before.settings.lateFeeFrom ?? "",
    };
    const row = (bank: string, iban: string, holder: string) => ({ bank, iban, holder });
    const empty = row("", "", "");

    const bad = await saveInstitution(admin, {
      ...base,
      bankAccounts: [row("Banco Exemplo", "AO06 9999 0001 0001 2345 6786 2", "Universidade Palanca"), empty, empty],
    }).catch((e) => e);
    expect(bad).toBeInstanceOf(AdminError);
    expect(bad.fieldErrors).toEqual({ iban_0: "Este IBAN não está certo: confira os algarismos." });
    expect((await getInstitution(admin)).settings.bankAccounts).toEqual(before.settings.bankAccounts);

    // The same accounts as typed in the form (grouped IBANs) change nothing.
    const same = (before.settings.bankAccounts ?? []).map((a) => row(a.bank, a.iban.replace(/(.{4})/g, "$1 "), a.holder));
    expect(await saveInstitution(admin, { ...base, bankAccounts: [...same, empty] })).toEqual([]);

    expect(await saveInstitution(admin, { ...base, bankAccounts: [empty, row("Banco Exemplo", "ao06999900010001234567861", "UniPalanca"), empty] })).toEqual([
      "bankAccounts",
    ]);
    expect((await getInstitution(admin)).settings.bankAccounts).toEqual([{ bank: "Banco Exemplo", iban: "AO06999900010001234567861", holder: "UniPalanca" }]);
    // A form without the accounts leaves them; all rows emptied removes them.
    expect(await saveInstitution(admin, base)).toEqual([]);
    expect(await saveInstitution(admin, { ...base, bankAccounts: [empty, empty, empty] })).toEqual(["bankAccounts"]);
    expect((await getInstitution(admin)).settings.bankAccounts).toEqual([]);
  });

  it("keeps the taxa de recurso, in kwanzas, or none", async () => {
    const before = await getInstitution(admin);
    const base = {
      name: before.name,
      shortName: before.shortName ?? "",
      nif: before.nif ?? "",
      email: before.email ?? "",
      phone: before.phone ?? "",
      website: before.website ?? "",
      emailDomain: before.emailDomain ?? "",
      province: before.province ?? "",
      municipality: before.municipality ?? "",
      address: before.address ?? "",
      pautaVisibility: before.settings.pautaVisibility ?? "numero",
      paymentReminderDays: before.settings.paymentReminderDays ?? 10,
      lateFeePercent: before.settings.lateFeePercent ?? 0,
      lateFeeFrom: before.settings.lateFeeFrom ?? "",
    };
    expect(recursoFeeCents(before.settings)).toBe(2_500_00); // the demo's
    const bad = await saveInstitution(admin, { ...base, recursoFee: "dois mil" }).catch((e) => e);
    expect(Object.keys(bad.fieldErrors)).toEqual(["recursoFee"]);
    expect(Object.keys((await saveInstitution(admin, { ...base, recursoFee: "2 000 000" }).catch((e) => e)).fieldErrors)).toEqual(["recursoFee"]);
    // The amount as shown in the form changes nothing.
    expect(await saveInstitution(admin, { ...base, recursoFee: "2 500,00" })).toEqual([]);
    expect(await saveInstitution(admin, { ...base, recursoFee: "3.000" })).toEqual(["recursoFeeCents"]);
    expect(recursoFeeCents((await getInstitution(admin)).settings)).toBe(3_000_00);
    // A form without it leaves it; empty turns it off.
    expect(await saveInstitution(admin, base)).toEqual([]);
    expect(await saveInstitution(admin, { ...base, recursoFee: "" })).toEqual(["recursoFeeCents"]);
    expect(recursoFeeCents((await getInstitution(admin)).settings)).toBe(0);
    const [log] = await (await getDb())
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "definicoes.alteradas"))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(1);
    expect(log.summary).toContain("taxa de recurso");
  });

  it("keeps the época especial's fee and whether only those who paid sit the exam", async () => {
    const before = await getInstitution(admin);
    const base = {
      name: before.name,
      shortName: before.shortName ?? "",
      nif: before.nif ?? "",
      email: before.email ?? "",
      phone: before.phone ?? "",
      website: before.website ?? "",
      emailDomain: before.emailDomain ?? "",
      province: before.province ?? "",
      municipality: before.municipality ?? "",
      address: before.address ?? "",
      pautaVisibility: before.settings.pautaVisibility ?? "numero",
      paymentReminderDays: before.settings.paymentReminderDays ?? 10,
      lateFeePercent: before.settings.lateFeePercent ?? 0,
      lateFeeFrom: before.settings.lateFeeFrom ?? "",
    };
    expect(especialFeeCents(before.settings)).toBe(2_000_00); // the demo's
    expect(resitFeeRequired(before.settings)).toBe(false); // never set: off
    expect(Object.keys((await saveInstitution(admin, { ...base, especialFee: "-1" }).catch((e) => e)).fieldErrors)).toEqual(["especialFee"]);
    // Saving the rule off, as the form does when it was never set, changes nothing.
    expect(await saveInstitution(admin, { ...base, especialFee: "2 000,00", resitFeeRequired: false })).toEqual([]);
    expect(await saveInstitution(admin, { ...base, especialFee: "1.750", resitFeeRequired: true })).toEqual(["especialFeeCents", "resitFeeRequired"]);
    const after = (await getInstitution(admin)).settings;
    expect(especialFeeCents(after)).toBe(1_750_00);
    expect(resitFeeRequired(after)).toBe(true);
    const db = await getDb();
    const [log] = await db
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "definicoes.alteradas"))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(1);
    expect(log.summary).toBe("Alterou os dados da universidade: taxa da época especial, pagamento antes do exame");
    expect(await saveInstitution(admin, { ...base, especialFee: "", resitFeeRequired: false })).toEqual(["especialFeeCents", "resitFeeRequired"]);
    expect(especialFeeCents((await getInstitution(admin)).settings)).toBe(0);
  });

  it("keeps what the suggested year counts: disciplinas, credits or both", async () => {
    const before = await getInstitution(admin);
    const base = {
      name: before.name,
      shortName: before.shortName ?? "",
      nif: before.nif ?? "",
      email: before.email ?? "",
      phone: before.phone ?? "",
      website: before.website ?? "",
      emailDomain: before.emailDomain ?? "",
      province: before.province ?? "",
      municipality: before.municipality ?? "",
      address: before.address ?? "",
      pautaVisibility: before.settings.pautaVisibility ?? "numero",
      paymentReminderDays: before.settings.paymentReminderDays ?? 10,
      lateFeePercent: before.settings.lateFeePercent ?? 0,
      lateFeeFrom: before.settings.lateFeeFrom ?? "",
    };
    expect(progressionRule(before.settings)).toEqual({ by: "disciplinas", maxOwed: 2, maxCredits: 12 }); // never set
    const bad = await saveInstitution(admin, { ...base, progressionBy: "media", maxOwedCreditsToProgress: 121, maxOwedToProgress: 2 }).catch((e) => e);
    expect(Object.keys(bad.fieldErrors).sort()).toEqual(["maxOwedCreditsToProgress", "progressionBy"]);
    expect(Object.keys((await saveInstitution(admin, { ...base, maxOwedCreditsToProgress: 2.5 }).catch((e) => e)).fieldErrors)).toEqual(["maxOwedCreditsToProgress"]);
    // The form as shown, defaults never set, changes nothing.
    expect(await saveInstitution(admin, { ...base, progressionBy: "disciplinas", maxOwedCreditsToProgress: 12 })).toEqual([]);
    expect(await saveInstitution(admin, { ...base, progressionBy: "ambos", maxOwedCreditsToProgress: 18 })).toEqual(["maxOwedCreditsToProgress", "progressionBy"]);
    expect(progressionRule((await getInstitution(admin)).settings)).toEqual({ by: "ambos", maxOwed: 2, maxCredits: 18 });
    const [log] = await (await getDb())
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "definicoes.alteradas"))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(1);
    expect(log.summary).toBe("Alterou os dados da universidade: créditos em atraso para transitar, regra de transição");
    // A form without them leaves them.
    expect(await saveInstitution(admin, base)).toEqual([]);
    expect(await saveInstitution(admin, { ...base, progressionBy: "disciplinas", maxOwedCreditsToProgress: 12 })).toEqual(["maxOwedCreditsToProgress", "progressionBy"]);
  });

  it("keeps which kinds of charge are taken only in full", async () => {
    const before = await getInstitution(admin);
    const base = {
      name: before.name,
      shortName: before.shortName ?? "",
      nif: before.nif ?? "",
      email: before.email ?? "",
      phone: before.phone ?? "",
      website: before.website ?? "",
      emailDomain: before.emailDomain ?? "",
      province: before.province ?? "",
      municipality: before.municipality ?? "",
      address: before.address ?? "",
      pautaVisibility: before.settings.pautaVisibility ?? "numero",
      paymentReminderDays: before.settings.paymentReminderDays ?? 10,
      lateFeePercent: before.settings.lateFeePercent ?? 0,
      lateFeeFrom: before.settings.lateFeeFrom ?? "",
    };
    expect(fullPaymentKinds(before.settings)).toEqual([]); // never set: any part
    expect(Object.keys((await saveInstitution(admin, { ...base, fullPaymentKinds: ["propina", "doacao"] }).catch((e) => e)).fieldErrors)).toEqual(["fullPaymentKinds"]);
    // None ticked, as the form sends when it was never set, changes nothing.
    expect(await saveInstitution(admin, { ...base, fullPaymentKinds: [] })).toEqual([]);
    expect(await saveInstitution(admin, { ...base, fullPaymentKinds: ["multa", "propina"] })).toEqual(["fullPaymentKinds"]);
    expect(fullPaymentKinds((await getInstitution(admin)).settings)).toEqual(["propina", "multa"]);
    // The same, in another order, changes nothing; a form without it leaves it.
    expect(await saveInstitution(admin, { ...base, fullPaymentKinds: ["propina", "multa"] })).toEqual([]);
    expect(await saveInstitution(admin, base)).toEqual([]);
    const [log] = await (await getDb())
      .select()
      .from(schema.auditLog)
      .where(eq(schema.auditLog.action, "definicoes.alteradas"))
      .orderBy(desc(schema.auditLog.createdAt))
      .limit(1);
    expect(log.summary).toBe("Alterou os dados da universidade: pagamento por inteiro");
    expect(await saveInstitution(admin, { ...base, fullPaymentKinds: [] })).toEqual(["fullPaymentKinds"]);
  });

  it("merges the general log with grade workflow events, newest first", async () => {
    const all = await listActivity(admin, { limit: 200 });
    const actions = all.entries.map((e) => e.action);
    expect(actions).toContain("utilizador.criado");
    expect(actions).toContain("utilizador.permissoes");
    expect(actions.some((a) => a.startsWith("pauta."))).toBe(true);
    expect(actions).not.toContain("pauta.lancamento");
    const times = all.entries.map((e) => e.at.getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);

    const users = await listActivity(admin, { group: "utilizadores" });
    expect(users.entries.every((e) => e.group === "utilizadores")).toBe(true);
    await expect(listActivity(lecturer)).rejects.toThrow(AdminError);
  });
});

describe("academic structure", () => {
  it("builds a new course from faculty to turma with assigned lecturers", async () => {
    const faculty = await saveFaculty(admin, { code: "fcs", name: "Faculdade de Ciências Sociais" });
    expect(faculty.code).toBe("FCS");
    await expect(saveFaculty(admin, { code: "FCS", name: "Outra" })).rejects.toThrow(StructureError);
    const dep = await saveDepartment(admin, { facultyId: faculty.id, code: "DSO", name: "Departamento de Sociologia" });
    const course = await saveCourse(admin, { departmentId: dep.id, code: "SOC", name: "Sociologia", degree: "Licenciatura", durationYears: 4 });
    await saveDiscipline(admin, { courseId: course.id, code: "SOC101", name: "Introdução à Sociologia", yearOfStudy: 1, semesterNumber: 1, credits: 6, workloadHours: 72 });
    await saveDiscipline(admin, { courseId: course.id, code: "SOC102", name: "Antropologia", yearOfStudy: 1, semesterNumber: 2, credits: 6, workloadHours: 72 });
    await expect(
      saveDiscipline(admin, { courseId: course.id, code: "SOC501", name: "Fora do plano", yearOfStudy: 5, semesterNumber: 1, credits: 6, workloadHours: 72 }),
    ).rejects.toThrow(StructureError);

    const db = await getDb();
    const [year] = await db.select().from(schema.academicYears).where(eq(schema.academicYears.isCurrent, true));
    const group = await createClassGroup(admin, { courseId: course.id, academicYearId: year.id, yearOfStudy: 1, code: "soc1-m1", regime: "regular", shift: "manha" });
    expect((await generateOfferings(admin, group.id)).opened).toBe(2);
    expect((await generateOfferings(admin, group.id)).opened).toBe(0); // idempotent
    // A double click: two requests at once open each disciplina once (audit D5).
    const twin = await createClassGroup(admin, { courseId: course.id, academicYearId: year.id, yearOfStudy: 1, code: "soc1-n1", regime: "pos_laboral", shift: "noite" });
    const both = await Promise.all([generateOfferings(admin, twin.id), generateOfferings(admin, twin.id)]);
    expect(both[0].opened + both[1].opened).toBe(2);
    const twinOfferings = await db.select().from(schema.offerings).where(eq(schema.offerings.classGroupId, twin.id));
    expect(twinOfferings).toHaveLength(2);
    expect(await db.select().from(schema.gradeSheets).where(inArray(schema.gradeSheets.offeringId, twinOfferings.map((o) => o.id)))).toHaveLength(2);

    const detail = await getClassGroup(admin, group.id);
    expect(detail?.offerings.every((o) => o.sheetStatus === "rascunho")).toBe(true);
    const [l] = await db.select().from(schema.lecturers).where(eq(schema.lecturers.userId, lecturer.userId));
    await assignLecturer(admin, detail!.offerings[0].id, l.id);
    const after = await getClassGroup(admin, group.id);
    expect(after?.offerings.find((o) => o.id === detail!.offerings[0].id)?.lecturerId).toBe(l.id);

    // In use: refused. Unused: removed.
    await expect(removeItem(admin, "curso", course.id)).rejects.toThrow(/já está a ser usado/);
    const spare = await saveFaculty(admin, { code: "TMP", name: "Faculdade temporária" });
    await removeItem(admin, "faculdade", spare.id);
  });

  it("opens a new academic year and switches the current semester", async () => {
    const year = await createAcademicYear(admin, { startsOn: "2027-10-04", endsOn: "2028-07-28" });
    expect(year.label).toBe("2027/2028");
    await expect(createAcademicYear(admin, { startsOn: "2027-09-01", endsOn: "2028-07-01" })).rejects.toThrow(/já existe/);
    await expect(saveSemester(admin, { academicYearId: year.id, number: 1, startsOn: "2027-01-01", endsOn: "2027-03-01" })).rejects.toThrow(
      StructureError,
    );
    const sem = await saveSemester(admin, { academicYearId: year.id, number: 1, startsOn: "2027-10-04", endsOn: "2028-02-25" });
    await setCurrentSemester(admin, sem.id);

    const db = await getDb();
    const current = await db.select().from(schema.semesters).where(and(eq(schema.semesters.tenantId, admin.tenantId), eq(schema.semesters.isCurrent, true)));
    expect(current.map((c) => c.id)).toEqual([sem.id]);
    const years = await db.select().from(schema.academicYears).where(eq(schema.academicYears.isCurrent, true));
    expect(years.map((y) => y.label)).toEqual(["2027/2028"]);
  });

  it("is closed to people without the permission", async () => {
    await expect(saveFaculty(secretaria, { code: "X", name: "Faculdade X" })).rejects.toThrow(/permissão/);
  });
});

describe("âmbito (faculty or course scope)", () => {
  it("limits a Secretaria to one faculty, everywhere in the academic area", async () => {
    const faculty = await saveFaculty(admin, { code: "FDI", name: "Faculdade de Direito" });
    const dep = await saveDepartment(admin, { facultyId: faculty.id, code: "DCJ", name: "Departamento de Ciências Jurídicas" });
    const law = await saveCourse(admin, { departmentId: dep.id, code: "DIR", name: "Direito", degree: "Licenciatura", durationYears: 5 });

    const everywhere = await listAllSheets(secretaria);
    expect(everywhere.length).toBeGreaterThan(0);
    const db = await getDb();
    const [submitted] = await db.select({ id: schema.gradeSheets.id }).from(schema.gradeSheets).where(eq(schema.gradeSheets.status, "submetida")).limit(1);

    expect(await setScope(admin, secretaria.userId, `faculdade:${faculty.id}`)).toBe("Faculdade de Direito");
    const scoped = await viewerFor(secretaria.email);

    // Pautas of Engenharia are out of reach.
    expect(await listAllSheets(scoped)).toEqual([]);
    await expect(validateSheet(scoped, submitted.id)).rejects.toThrow(/âmbito/);
    await expect(getSheetDetail(scoped, submitted.id)).rejects.toThrow(/âmbito/);
    // Students and courses: only Direito.
    expect((await listStudents(scoped)).rows).toEqual([]);
    expect((await getRegistrationContext(scoped)).courses.map((c) => c.id)).toEqual([law.id]);
    expect((await listFeePlans(scoped)).rows.map((r) => r.courseId)).toEqual([law.id]);
    // University-wide powers are not kept inside a scope.
    expect(can(scoped, "regulamento.editar")).toBe(false);
    expect(can(scoped, "pautas.validar")).toBe(true);

    // A faculty that limits someone can't be removed.
    await expect(removeItem(admin, "faculdade", faculty.id)).rejects.toThrow(/já está a ser usado/);

    expect(await setScope(admin, secretaria.userId, "")).toBeNull();
    const back = await viewerFor(secretaria.email);
    expect((await listAllSheets(back)).length).toBe(everywhere.length);
    await expect(getSheetDetail(back, submitted.id)).resolves.toBeTruthy();
  });

  it("never limits an administrator, and rejects unknown scopes", async () => {
    await expect(setScope(admin, admin.userId, "")).rejects.toThrow(/administrador/);
    await expect(setScope(admin, secretaria.userId, "curso:00000000-0000-0000-0000-000000000000")).rejects.toThrow(AdminError);
    await expect(setScope(secretaria, lecturer.userId, "")).rejects.toThrow(/permissão/);
  });
});

describe("the activity log", () => {
  it("can't be changed or deleted, even by the database user", async () => {
    const db = await getDb();
    const [entry] = await db.select().from(schema.auditLog).limit(1);
    await expect(db.update(schema.auditLog).set({ summary: "alterado" }).where(eq(schema.auditLog.id, entry.id))).rejects.toThrow();
    await expect(db.delete(schema.auditLog).where(eq(schema.auditLog.id, entry.id))).rejects.toThrow();
    const [grade] = await db.select().from(schema.gradeAuditLog).limit(1);
    await expect(db.delete(schema.gradeAuditLog).where(eq(schema.gradeAuditLog.id, grade.id))).rejects.toThrow();
    const [still] = await db.select().from(schema.auditLog).where(eq(schema.auditLog.id, entry.id));
    expect(still.summary).toBe(entry.summary);
  });
});
