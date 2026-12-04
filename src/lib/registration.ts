/**
 * Student registration rules shared by the single-student form and the
 * spreadsheet import. Pure functions: no database access.
 */
import { fold, isValidBI, normalizePhone, parseDateDMY, PROVINCES } from "./locale";

export type Regime = "regular" | "pos_laboral" | "fim_de_semana";

/** Spreadsheet columns, in template order. Both the form and the CSV use these keys. */
export const STUDENT_COLUMNS = [
  { key: "nome", label: "Nome completo", required: true, example: "Lourenço Manuel Tchiyevo" },
  { key: "bi", label: "N.º do BI", required: true, example: "005678123LA042" },
  { key: "data_nascimento", label: "Data de nascimento (DD/MM/AAAA)", required: true, example: "15/03/2006" },
  { key: "genero", label: "Género (M/F)", required: true, example: "M" },
  { key: "telefone", label: "Telefone", required: true, example: "923 456 789" },
  { key: "email_pessoal", label: "Email pessoal", required: false, example: "lourenco.t@gmail.com" },
  { key: "provincia", label: "Província", required: true, example: "Luanda" },
  { key: "municipio", label: "Município", required: true, example: "Viana" },
  { key: "bairro", label: "Bairro / Comuna", required: false, example: "Zango 2" },
  { key: "morada", label: "Rua e casa", required: false, example: "Rua 5, Casa 12" },
  { key: "curso", label: "Código do curso", required: true, example: "EI" },
  { key: "ano", label: "Ano curricular", required: true, example: "1" },
  { key: "turma", label: "Código da turma", required: false, example: "EI1-M1" },
  { key: "regime", label: "Regime (regular, pós-laboral, fim de semana)", required: false, example: "regular" },
  { key: "ano_ingresso", label: "Ano de ingresso", required: true, example: "2026" },
  { key: "numero", label: "N.º de estudante (só para estudantes já existentes)", required: false, example: "" },
] as const;

export type StudentColumn = (typeof STUDENT_COLUMNS)[number]["key"];
export type StudentRowInput = Partial<Record<StudentColumn, string>>;

export type RegistrationContext = {
  /** Current calendar year in Luanda. */
  currentYear: number;
  courses: { id: string; code: string; name: string; durationYears: number }[];
  /** Turmas of the current academic year. */
  classGroups: { id: string; code: string; courseId: string; yearOfStudy: number; regime: Regime }[];
};

export type StudentRegistration = {
  fullName: string;
  biNumber: string;
  birthDate: string;
  gender: "M" | "F";
  phone: string;
  personalEmail: string | null;
  province: string;
  municipality: string;
  neighbourhood: string | null;
  street: string | null;
  courseId: string;
  yearOfStudy: number;
  classGroupId: string | null;
  regime: Regime;
  admissionYear: number;
  studentNumber: string | null;
};

export type FieldErrors = Partial<Record<StudentColumn, string>>;

const REGIMES: Record<string, Regime> = {
  regular: "regular",
  diurno: "regular",
  "pos-laboral": "pos_laboral",
  "pos laboral": "pos_laboral",
  pos_laboral: "pos_laboral",
  "fim de semana": "fim_de_semana",
  fim_de_semana: "fim_de_semana",
};

/** Proper-case a name typed in capitals: "JOÃO DA SILVA" → "João da Silva". */
export function tidyName(name: string) {
  const small = new Set(["da", "de", "do", "das", "dos", "e"]);
  const words = name.trim().replace(/\s+/g, " ").split(" ");
  if (name !== name.toUpperCase() && name !== name.toLowerCase()) return words.join(" ");
  return words
    .map((w, i) => {
      const l = w.toLocaleLowerCase("pt");
      return i > 0 && small.has(l) ? l : l.charAt(0).toLocaleUpperCase("pt") + l.slice(1);
    })
    .join(" ");
}

/** The personal data of a student: who they are and how to reach them. */
export type PersonalData = Pick<
  StudentRegistration,
  "fullName" | "biNumber" | "birthDate" | "gender" | "phone" | "personalEmail" | "province" | "municipality" | "neighbourhood" | "street"
>;

/** Field label per personal-data column, for change logs and error lists. */
export const PERSONAL_LABEL: Record<keyof PersonalData, string> = {
  fullName: "Nome",
  biNumber: "N.º do BI",
  birthDate: "Data de nascimento",
  gender: "Género",
  phone: "Telefone",
  personalEmail: "Email pessoal",
  province: "Província",
  municipality: "Município",
  neighbourhood: "Bairro / Comuna",
  street: "Rua e casa",
};

/**
 * The identification and contact columns, as registered or as corrected later
 * by the Secretaria. `currentYear` is the calendar year in Luanda.
 */
export function validatePersonalData(
  raw: StudentRowInput,
  currentYear: number,
): { ok: true; data: PersonalData } | { ok: false; errors: FieldErrors } {
  const errors: FieldErrors = {};
  const v = (k: StudentColumn) => (raw[k] ?? "").trim();

  const fullName = tidyName(v("nome"));
  if (fullName.split(" ").length < 2) errors.nome = "Indique o nome completo (nome e apelido).";

  const biNumber = v("bi").toUpperCase().replace(/\s/g, "");
  if (!isValidBI(biNumber)) errors.bi = "BI inválido. Formato: 9 dígitos, 2 letras e 3 dígitos (ex.: 005678123LA042).";

  const birthDate = parseDateDMY(v("data_nascimento"));
  if (!birthDate) errors.data_nascimento = "Data inválida. Use DD/MM/AAAA.";
  else {
    const age = currentYear - Number(birthDate.slice(0, 4));
    if (age < 14 || age > 90) errors.data_nascimento = "Verifique a data de nascimento.";
  }

  const g = fold(v("genero"));
  const gender = g === "m" || g === "masculino" ? "M" : g === "f" || g === "feminino" ? "F" : null;
  if (!gender) errors.genero = "Indique M ou F.";

  const phone = normalizePhone(v("telefone"));
  if (!phone) errors.telefone = "Telefone inválido. Use um número angolano (9 dígitos, começa por 9).";

  const personalEmail = v("email_pessoal").toLowerCase() || null;
  if (personalEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(personalEmail)) errors.email_pessoal = "Email inválido.";

  const province = PROVINCES.find((p) => fold(p) === fold(v("provincia")));
  if (!province) errors.provincia = "Província desconhecida.";

  const municipality = v("municipio");
  if (!municipality) errors.municipio = "Indique o município.";

  if (Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      fullName,
      biNumber,
      birthDate: birthDate!,
      gender: gender!,
      phone: phone!,
      personalEmail,
      province: province!,
      municipality,
      neighbourhood: v("bairro") || null,
      street: v("morada") || null,
    },
  };
}

export function validateStudentRow(
  raw: StudentRowInput,
  ctx: RegistrationContext,
): { ok: true; data: StudentRegistration } | { ok: false; errors: FieldErrors } {
  const personal = validatePersonalData(raw, ctx.currentYear);
  const errors: FieldErrors = personal.ok ? {} : { ...personal.errors };
  const v = (k: StudentColumn) => (raw[k] ?? "").trim();

  const course = ctx.courses.find((c) => fold(c.code) === fold(v("curso")));
  if (!course) errors.curso = "Curso desconhecido. Use o código do curso.";

  const yearOfStudy = Number(v("ano"));
  if (!Number.isInteger(yearOfStudy) || yearOfStudy < 1 || (course && yearOfStudy > course.durationYears)) {
    errors.ano = course ? `Ano curricular entre 1 e ${course.durationYears}.` : "Ano curricular inválido.";
  }

  const regimeRaw = fold(v("regime"));
  const cg = v("turma") ? ctx.classGroups.find((c) => fold(c.code) === fold(v("turma"))) : undefined;
  // Left blank, the regime follows the turma (a pós-laboral turma makes a pós-laboral student).
  const regime: Regime | undefined = regimeRaw === "" ? (cg?.regime ?? "regular") : REGIMES[regimeRaw];
  if (!regime) errors.regime = "Regime inválido. Use regular, pós-laboral ou fim de semana.";

  let classGroupId: string | null = null;
  if (v("turma")) {
    if (!cg) errors.turma = "Turma não existe no ano lectivo actual.";
    else if (course && cg.courseId !== course.id) errors.turma = "A turma não pertence a este curso.";
    else if (cg.yearOfStudy !== yearOfStudy) errors.turma = `A turma é do ${cg.yearOfStudy}.º ano.`;
    else classGroupId = cg.id;
  }

  const admissionYear = Number(v("ano_ingresso"));
  if (!Number.isInteger(admissionYear) || admissionYear > ctx.currentYear || admissionYear < ctx.currentYear - 15) {
    errors.ano_ingresso = "Ano de ingresso inválido.";
  }

  const studentNumber = v("numero") || null;
  if (studentNumber && !/^\d{6,12}$/.test(studentNumber)) errors.numero = "O n.º de estudante deve ter 6 a 12 dígitos.";

  if (!personal.ok || Object.keys(errors).length) return { ok: false, errors };
  return {
    ok: true,
    data: {
      ...personal.data,
      courseId: course!.id,
      yearOfStudy,
      classGroupId,
      regime: regime!,
      admissionYear,
      studentNumber,
    },
  };
}

/* ───────────── CSV ───────────── */

/**
 * Parse CSV text (RFC 4180 quoting). Detects ";" (Excel in Portuguese) or ","
 * from the header line. Returns header keys folded to the column keys.
 */
export function parseCsv(text: string): { header: string[]; rows: string[][] } {
  const clean = text.replace(/^﻿/, "");
  const firstLine = clean.split(/\r?\n/, 1)[0] ?? "";
  const delimiter = (firstLine.match(/;/g)?.length ?? 0) > (firstLine.match(/,/g)?.length ?? 0) ? ";" : ",";

  const records: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    if (quoted) {
      if (c === '"' && clean[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === "") quoted = true;
    else if (c === delimiter) {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && clean[i + 1] === "\n") i++;
      row.push(field);
      records.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field !== "" || row.length) {
    row.push(field);
    records.push(row);
  }
  const nonEmpty = records.filter((r) => r.some((f) => f.trim() !== ""));
  const [header = [], ...rows] = nonEmpty;
  return { header: header.map((h) => fold(h).replace(/[\s.]+/g, "_")), rows };
}

/** Map CSV records to row inputs; reports header columns that are missing or unknown. */
export function csvToRows(text: string) {
  const { header, rows } = parseCsv(text);
  const known = new Set<string>(STUDENT_COLUMNS.map((c) => c.key));
  const missing = STUDENT_COLUMNS.filter((c) => c.required && !header.includes(c.key)).map((c) => c.key);
  const unknown = header.filter((h) => h && !known.has(h));
  const inputs = rows.map((r) =>
    Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""]).filter(([h]) => known.has(h))) as StudentRowInput,
  );
  return { inputs, missing, unknown };
}

export function csvTemplate() {
  const esc = (s: string) => (/[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  return [
    STUDENT_COLUMNS.map((c) => c.key).join(";"),
    STUDENT_COLUMNS.map((c) => esc(c.example)).join(";"),
  ].join("\r\n") + "\r\n";
}

/* ───────────── Institutional email & activation codes ───────────── */

/** "Lourenço Manuel Tchiyevo" → "lourenco.tchiyevo" */
export function emailLocalPart(fullName: string) {
  const parts = fold(fullName)
    .replace(/[^a-z\s-]/g, "")
    .split(/\s+/)
    .filter(Boolean);
  return [parts[0], parts.length > 1 ? parts[parts.length - 1] : null].filter(Boolean).join(".");
}

/** Codes avoid look-alike characters (0/O, 1/I/L) so they survive being read aloud or printed. */
const CODE_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

export function generateActivationCode(random: (n: number) => Uint8Array = (n) => crypto.getRandomValues(new Uint8Array(n))) {
  const bytes = random(8);
  const chars = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
  return `${chars.slice(0, 4)}-${chars.slice(4)}`;
}

/** Accepts the code with or without the dash, any case, stray spaces. */
export function normalizeActivationCode(code: string) {
  const c = code.toUpperCase().replace(/[^A-Z0-9]/g, "");
  return c.length === 8 ? `${c.slice(0, 4)}-${c.slice(4)}` : null;
}

/* ───────────── Matrícula status (the student's life-cycle) ───────────── */

/**
 * `students.status` is the life-cycle: matriculado (studying), suspenso
 * (paused, may come back), anulado (left; final) or concluido (finished the
 * course; final). Each academic year's `enrollments` row says whether the
 * student renewed the matrícula that year, and mirrors a suspension or
 * annulment made during it. ("inscrito" is not used for students.)
 */
export type StudentStatus = "matriculado" | "inscrito" | "suspenso" | "anulado" | "concluido";

export const STATUS_CHANGES: Record<StudentStatus, StudentStatus[]> = {
  matriculado: ["suspenso", "anulado", "concluido"],
  inscrito: ["suspenso", "anulado", "concluido"],
  suspenso: ["matriculado", "anulado"],
  anulado: [],
  concluido: [],
};

/** The button for moving a student to each status. */
export const STATUS_ACTION: Record<Exclude<StudentStatus, "inscrito">, string> = {
  matriculado: "Reactivar a matrícula",
  suspenso: "Suspender a matrícula",
  anulado: "Anular a matrícula",
  concluido: "Dar o curso como concluído",
};

export function canChangeStatus(from: StudentStatus, to: StudentStatus) {
  return STATUS_CHANGES[from].includes(to);
}

export const ACTIVATION_HOURS = 72;
export const ACTIVATION_MAX_ATTEMPTS = 5;
export const MIN_PASSWORD_LENGTH = 8;
