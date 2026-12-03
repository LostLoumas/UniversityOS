import { formatDateTime, ordinalYear } from "@/lib/locale";

export type SlipInstitution = { name: string; shortName: string; phone: string | null };

type SlipStaff = {
  fullName: string;
  email: string;
  roleLabel: string;
  staffNumber: string | null;
};

type SlipStudent = {
  fullName: string;
  studentNumber: string;
  email: string;
  course: string;
  classCode: string | null;
  yearOfStudy: number;
};

/**
 * The paper the Secretaria hands over at the counter: proof of registration on
 * top, the activation code on a tear-off stub below. The code is shown only
 * here, once; the server keeps only its hash.
 */
export function ActivationSlip({
  student,
  staff,
  code,
  expiresAt,
  institution,
  origin,
  reissue = false,
}: {
  student: SlipStudent | null;
  staff?: SlipStaff;
  code: string;
  expiresAt: string;
  institution: SlipInstitution;
  origin: string;
  reissue?: boolean;
}) {
  return (
    <article className="slip card overflow-hidden">
      {student && (
        <div className="px-6 pt-6 pb-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="eyebrow">{institution.name}</p>
              <h2 className="mt-1 font-display text-[22px] leading-tight font-medium">
                {reissue ? "Novo código de acesso" : "Comprovativo de matrícula"}
              </h2>
            </div>
            <p className="text-right font-mono text-[12px] text-ink-3">
              N.º de estudante
              <span className="block text-[20px] font-semibold tracking-wide text-ink">{student.studentNumber}</span>
            </p>
          </div>
          <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 text-[14px] sm:grid-cols-4">
            <Item label="Nome" wide>
              {student.fullName}
            </Item>
            <Item label="Curso" wide>
              {student.course}
            </Item>
            <Item label="Ano">{ordinalYear(student.yearOfStudy)}</Item>
            <Item label="Turma">{student.classCode ?? "Por atribuir"}</Item>
            <Item label="Email institucional" wide>
              <span className="font-mono text-[13px]">{student.email}</span>
            </Item>
          </dl>
        </div>
      )}

      {staff && (
        <div className="px-6 pt-6 pb-5">
          <p className="eyebrow">{institution.name}</p>
          <h2 className="mt-1 font-display text-[22px] leading-tight font-medium">
            {reissue ? "Novo código de acesso" : "Acesso ao portal"}
          </h2>
          <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-3 text-[14px] sm:grid-cols-4">
            <Item label="Nome" wide>
              {staff.fullName}
            </Item>
            <Item label="Função">{staff.roleLabel}</Item>
            <Item label="N.º de funcionário">{staff.staffNumber ?? "—"}</Item>
            <Item label="Email institucional (para entrar)" wide>
              <span className="font-mono text-[13px]">{staff.email}</span>
            </Item>
          </dl>
        </div>
      )}

      <div className="slip-stub relative border-t-2 border-dashed border-line-strong bg-canvas/60 px-6 pt-5 pb-6">
        <span aria-hidden className="no-print absolute -top-3 left-6 bg-surface px-1.5 text-[11px] text-ink-3">
          ✂ entregar {staff ? "ao titular" : "ao estudante"}
        </span>
        <div className="flex flex-wrap items-end justify-between gap-5">
          <div>
            <p className="eyebrow">Código de activação</p>
            <p className="mt-2 flex items-center gap-1 font-mono" aria-label={`Código ${code.split("").join(" ")}`}>
              {code.split("").map((c, i) =>
                c === "-" ? (
                  <span key={i} className="px-1 text-[20px] text-ink-3">
                    –
                  </span>
                ) : (
                  <span
                    key={i}
                    className="grid h-11 w-9 place-items-center rounded-md border border-line-strong bg-surface text-[22px] font-semibold text-ink"
                  >
                    {c}
                  </span>
                ),
              )}
            </p>
            <p className="mt-2 text-[12px] text-ink-3">Válido até {formatDateTime(expiresAt)} · uma única utilização</p>
          </div>
          <ol className="max-w-xs list-decimal space-y-1 pl-4 text-[13px] text-ink-2">
            <li>
              Abra <b className="font-mono text-[12px] text-ink">{origin.replace(/^https?:\/\//, "")}/ativar</b>
            </li>
            <li>
              Indique {staff ? "o email institucional" : "o n.º de estudante"}, o n.º do BI e este código.
            </li>
            <li>Escolha a sua palavra-passe. Não a partilhe com ninguém.</li>
          </ol>
        </div>
        <p className="mt-4 text-[12px] text-ink-3">
          A secretaria nunca pede a sua palavra-passe.
          {institution.phone && <> Dúvidas: {institution.phone}.</>}
        </p>
      </div>
    </article>
  );
}

function Item({ label, wide, children }: { label: string; wide?: boolean; children: React.ReactNode }) {
  return (
    <div className={wide ? "col-span-2" : ""}>
      <dt className="text-[11px] font-semibold tracking-wide text-ink-3 uppercase">{label}</dt>
      <dd className="mt-0.5 font-medium text-ink">{children}</dd>
    </div>
  );
}
