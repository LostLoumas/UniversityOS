import type { ReactNode } from "react";
import { formatVerificationCode } from "@/lib/finance";
import { DOCUMENT_KINDS, ordinal, type DocumentContent, type DocumentKind } from "@/lib/documents";
import { resultLabel } from "@/lib/grading";
import { formatDate, REGIME_LABEL } from "@/lib/locale";
import { formatGrade } from "./ui";

/**
 * An issued declaration or certificate, as printed. Everything on it comes
 * from `content`, frozen when the Secretaria issued it, so a reprint next
 * year says what it said then.
 */
export function IssuedDocument({
  kind,
  issuedAt,
  verificationCode,
  content: c,
  verifyAt,
}: {
  kind: DocumentKind;
  issuedAt: Date;
  verificationCode: string;
  content: DocumentContent;
  /** The portal's address, for the public check at /verificar. */
  verifyAt?: string;
}) {
  const st = c.student;
  const regime = REGIME_LABEL[st.regime as keyof typeof REGIME_LABEL] ?? st.regime;
  const place = c.institution.municipality ?? c.institution.province ?? "Luanda";
  const who = (
    <>
      <b className="font-semibold">{st.fullName}</b>, portador(a) do Bilhete de Identidade n.º{" "}
      <span className="font-mono">{st.biNumber ?? "—"}</span>, estudante n.º <span className="font-mono">{st.studentNumber}</span>
    </>
  );

  return (
    <article className="card rise mx-auto max-w-3xl p-8 md:p-14">
      <header className="border-b border-line pb-6 text-center">
        <p className="font-display text-[26px] font-medium">{c.institution.name}</p>
        <p className="mt-1 text-[13px] text-ink-3">
          {st.faculty}
          {c.institution.nif && <> · NIF {c.institution.nif}</>}
        </p>
        {c.institution.address && (
          <p className="text-[12px] text-ink-3">
            {c.institution.address}
            {c.institution.municipality && <>, {c.institution.municipality}</>}
            {c.institution.province && <>, {c.institution.province}</>}
          </p>
        )}
        <h1 className="eyebrow mt-8 text-[13px]">{DOCUMENT_KINDS[kind].label}</h1>
      </header>

      <div className="space-y-4 py-8 text-[15px] leading-[1.8] text-ink">
        {kind === "declaracao_matricula" && (
          <p>
            Para os devidos efeitos, declara-se que {who}, se encontra matriculado(a) no {ordinal(st.yearOfStudy)} ano do curso de{" "}
            {st.degree} em {st.course}, regime {regime.toLowerCase()}
            {c.academicYear && <>, no ano lectivo {c.academicYear}</>}.
          </p>
        )}
        {kind === "declaracao_frequencia" && (
          <p>
            Para os devidos efeitos, declara-se que {who}, frequenta o {ordinal(st.yearOfStudy)} ano do curso de {st.degree} em {st.course}
            {st.classCode && <>, turma {st.classCode}</>}, regime {regime.toLowerCase()}
            {c.academicYear && <>, no ano lectivo {c.academicYear}</>}.
          </p>
        )}
        {(kind === "certificado_notas" || kind === "historico") && (
          <p>
            Certifica-se que {who}, do curso de {st.degree} em {st.course}, obteve
            {kind === "certificado_notas" ? " aprovação nas disciplinas" : " os resultados"} abaixo indicados, segundo as pautas publicadas
            até à data deste documento.
          </p>
        )}
        {c.purpose && <p>Esta {kind.startsWith("declaracao") ? "declaração" : "certidão"} destina-se a: {c.purpose}.</p>}
        <p>Por ser verdade e me ter sido pedida, passa-se a presente, que vai assinada e autenticada com o selo branco desta instituição.</p>
      </div>

      {c.grades && (
        <div className="overflow-x-auto">
          {c.grades.length === 0 ? (
            <p className="border-y border-line py-4 text-center text-[14px] text-ink-3">Sem disciplinas concluídas até à data.</p>
          ) : (
            <table className="table-academic min-w-[520px] border-y border-line">
              <thead>
                <tr>
                  <th>Ano lectivo</th>
                  <th>Código</th>
                  <th>Disciplina</th>
                  <th className="text-right">Créd.</th>
                  <th className="text-right">Nota</th>
                  {kind === "historico" && <th>Resultado</th>}
                </tr>
              </thead>
              <tbody>
                {c.grades.map((g) => (
                  <tr key={`${g.code}-${g.academicYear}`}>
                    <td className="text-[13px] whitespace-nowrap text-ink-2">
                      {g.academicYear} · {g.semester}
                    </td>
                    <td className="font-mono text-[13px]">{g.code}</td>
                    <td>{g.discipline}</td>
                    <td className="text-right tabular">{g.credits}</td>
                    <td className="text-right font-mono font-medium">{g.final === null ? "—" : formatGrade(g.final)}</td>
                    {kind === "historico" && <td className="text-[13px]">{resultLabel(g.result)}</td>}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
          <dl className="mt-4 grid grid-cols-2 gap-4 text-[14px]">
            <Item label="Créditos obtidos" value={c.credits ?? 0} />
            <Item label="Média" value={c.average == null ? "—" : `${c.average.toFixed(2).replace(".", ",")} valores`} />
          </dl>
        </div>
      )}

      <div className="mt-12 grid gap-10 sm:grid-cols-2">
        <p className="text-[14px] text-ink-2">
          {place}, {formatDate(issuedAt)}
        </p>
        <div className="text-center text-[13px] text-ink-2">
          <div className="mx-auto mb-2 h-12 w-full max-w-56 border-b border-ink-3" aria-hidden />
          A Secretaria Académica
          <span className="block text-[12px] text-ink-3">Emitido por {c.issuedBy}</span>
        </div>
      </div>

      <footer className="mt-12 flex flex-wrap items-end justify-between gap-4 border-t border-line pt-4 text-[11px] text-ink-3">
        <p className="max-w-sm">
          Documento processado por computador. A versão digital é válida com o código de verificação; o original tem assinatura e selo
          branco.
        </p>
        <p className="text-right">
          Código de verificação
          <span className="mt-0.5 block font-mono text-[13px] tracking-wider text-ink-2">{formatVerificationCode(verificationCode)}</span>
          {verifyAt && <span className="mt-0.5 block">Confirme em {verifyAt.replace(/^https?:\/\//, "")}/verificar</span>}
        </p>
      </footer>
    </article>
  );
}

function Item({ label, value }: { label: string; value: ReactNode }) {
  return (
    <div>
      <dt className="eyebrow">{label}</dt>
      <dd className="mt-1 text-ink">{value}</dd>
    </div>
  );
}
