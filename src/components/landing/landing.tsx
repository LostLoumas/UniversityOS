import { Fragment } from "react";
import Link from "next/link";
import { ArrowRight, CalendarDays, ChevronDown, KeyRound, ReceiptText, ShieldCheck } from "lucide-react";
import { VerifyForm } from "@/app/verificar/verify-form";
import { PlayWhenSeen } from "./play-when-seen";
import { RoleTabs, type Role } from "./role-tabs";

/**
 * The public front page: what the portal is, the right door for each person
 * (sign in, first access, checking a document) and answers to the usual questions.
 * Signature: the régua de notas in the hero, where a grade crosses the pass mark.
 */
export function Landing() {
  return (
    <div className="lp">
      <Header />
      <main>
        <Hero />
        <Ruler />
        <Roles />
        <Year />
        <Verify />
        <Questions />
        <Closing />
      </main>
      <Footer />
    </div>
  );
}

const NAV = [
  { href: "#para-quem", label: "Para quem" },
  { href: "#ano-lectivo", label: "O ano lectivo" },
  { href: "#verificar", label: "Verificar" },
  { href: "#perguntas", label: "Perguntas" },
];

function Header() {
  return (
    <header className="lp-header sticky top-0 z-40 border-b border-transparent">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-6 px-5">
        <Link href="/" className="font-display text-[22px] font-medium tracking-tight">
          UniversityOS
        </Link>
        <nav aria-label="Secções" className="hidden md:block">
          <ul className="flex items-center gap-1">
            {NAV.map((n) => (
              <li key={n.href}>
                <a href={n.href} className="rounded-full px-3 py-2 text-[14px] font-medium text-ink-2 transition-colors hover:bg-sunken hover:text-ink">
                  {n.label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
        <div className="flex items-center gap-2">
          <Link href="/ativar" className="btn btn-quiet hidden sm:inline-flex">
            Primeiro acesso
          </Link>
          <Link href="/entrar" className="btn btn-primary">
            Entrar
          </Link>
        </div>
      </div>
    </header>
  );
}

/* ——— Hero ——— */

const HEADLINE = ["A", "sua", "vida", "académica,"];

function Hero() {
  return (
    <section className="relative overflow-hidden">
      <div aria-hidden className="lp-glow pointer-events-none absolute inset-0" />
      <div className="relative mx-auto grid max-w-6xl items-center gap-14 px-5 pt-14 pb-20 sm:pt-20 lg:grid-cols-[1.05fr_0.95fr] lg:gap-10 lg:pt-24 lg:pb-28">
        <div>
          <p className="lp-in eyebrow" style={{ animationDelay: "40ms" }}>
            Portal académico
          </p>
          <h1 className="mt-5 font-display text-[clamp(46px,7.2vw,86px)] leading-[0.98] font-normal tracking-[-0.03em]">
            {HEADLINE.map((w, i) => (
              <Fragment key={i}>
                <span className="lp-word">
                  <span style={{ animationDelay: `${120 + i * 70}ms` }}>{w}</span>
                </span>{" "}
              </Fragment>
            ))}
            <span className="lp-word">
              <span className="text-rio italic" style={{ animationDelay: "420ms" }}>
                sem filas.
              </span>
            </span>
          </h1>
          <p className="lp-in mt-7 max-w-[34rem] text-[18px] leading-relaxed text-ink-2" style={{ animationDelay: "560ms" }}>
            Notas e pautas, o horário da semana, as presenças e as propinas no mesmo lugar. Peça declarações e certificados sem ir à secretaria.
          </p>
          <div className="lp-in mt-9 flex flex-wrap items-center gap-3" style={{ animationDelay: "660ms" }}>
            <Link href="/entrar" className="btn btn-primary lp-cta h-12 px-6 text-[15px]">
              Entrar no portal <ArrowRight className="lp-cta-arrow size-4" aria-hidden />
            </Link>
            <Link href="/ativar" className="btn btn-quiet h-12 px-5 text-[15px]">
              <KeyRound className="size-4 text-rio" aria-hidden /> Primeiro acesso
            </Link>
          </div>
          <p className="lp-in mt-6 text-[14px] text-ink-3" style={{ animationDelay: "760ms" }}>
            Recebeu um recibo ou uma declaração?{" "}
            <a href="#verificar" className="font-semibold text-rio underline-offset-4 hover:underline">
              Confirme se é autêntico
            </a>
            , sem precisar de conta.
          </p>
        </div>

        <HeroCards />
      </div>
    </section>
  );
}

/** A grade sweeping along the 0–20 rule: 9 in the época normal, then 14 in the recurso. */
function HeroCards() {
  return (
    <PlayWhenSeen className="relative mx-auto mt-16 mb-20 w-full max-w-[440px] lg:mt-4 lg:mb-24 lg:mr-6">
      <p className="sr-only">Exemplo: Estatística, 14 valores, aprovado na época de recurso.</p>
      <div aria-hidden className="relative">
        {/* Next lesson */}
        <div className="lp-satellite absolute -top-[68px] -right-2 z-20 w-[216px] sm:-right-6" style={{ animationDelay: "1100ms, 2200ms" }}>
          <div className="card flex items-start gap-3 p-3.5 shadow-float">
            <span className="grid size-9 shrink-0 place-items-center rounded-[10px] bg-rio-soft text-rio">
              <CalendarDays className="size-[18px]" />
            </span>
            <span className="min-w-0">
              <span className="block text-[11px] font-semibold tracking-wide text-ink-3 uppercase">Próxima aula</span>
              <span className="block text-[14px] font-semibold">Segunda, 08:00</span>
              <span className="block truncate text-[12px] text-ink-2">Matemática Discreta · B-12</span>
            </span>
          </div>
        </div>

        {/* The grade */}
        <div className="lp-card-in card relative z-10 overflow-hidden p-6 shadow-float sm:p-7" style={{ animationDelay: "300ms" }}>
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="eyebrow">Notas · 1.º ano</p>
              <p className="mt-1.5 font-display text-[26px] leading-tight">Estatística</p>
            </div>
            <span className="rounded-full border border-line px-2.5 py-1 font-mono text-[11px] text-ink-3">2026/2027</span>
          </div>

          <div className="lp-grade mt-6">
            <div className="flex items-end gap-3">
              <span className="lp-num font-display text-[104px] leading-[0.8] tracking-[-0.04em] tabular" />
              <span className="pb-2 text-[14px] text-ink-3">valores</span>
            </div>
            <div className="relative mt-3 h-6 text-[13px] font-semibold">
              <span className="lp-st lp-st-fail absolute inset-0 text-fail">Reprovado · época normal</span>
              <span className="lp-st lp-st-pass absolute inset-0 text-pass">Aprovado · época de recurso</span>
            </div>

            <div className="relative mt-6 pb-7">
              <div className="relative h-2.5 rounded-full bg-sunken">
                <div className="lp-fill absolute inset-y-0 left-0 rounded-full" />
                <div className="absolute -top-2 h-[26px] w-[2px] -translate-x-1/2 rounded bg-ink-2" style={{ left: "50%" }} />
                <div className="lp-marker absolute top-1/2 size-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-[3px] border-white" />
              </div>
              <div className="absolute inset-x-0 bottom-0 font-mono text-[11px] text-ink-3">
                <span className="absolute left-0">0</span>
                <span className="absolute left-1/2 -translate-x-1/2 text-ink-2">10 · aprovação</span>
                <span className="absolute right-0">20</span>
              </div>
            </div>
          </div>
        </div>

        {/* A receipt */}
        <div className="lp-satellite absolute -bottom-[112px] -left-2 z-20 w-[230px] sm:-left-8" style={{ animationDelay: "1350ms, 2600ms" }}>
          <div className="card p-3.5 shadow-float">
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-2 text-[11px] font-semibold tracking-wide text-ink-3 uppercase">
                <ReceiptText className="size-4 text-rio" /> Propina de Novembro
              </span>
            </div>
            <div className="mt-2 flex items-baseline justify-between gap-2">
              <span className="text-[17px] font-semibold tabular">48 500,00 Kz</span>
              <span className="rounded-full bg-pass-soft px-2 py-0.5 text-[11px] font-semibold text-pass">Paga</span>
            </div>
            <p className="mt-1 font-mono text-[11px] text-ink-3">Recibo RC-2026/00042</p>
          </div>
        </div>
      </div>
    </PlayWhenSeen>
  );
}

/** The 0–20 scale as a divider, drawn in as it scrolls into view. */
function Ruler() {
  const marks = Array.from({ length: 21 }, (_, i) => i);
  return (
    <div aria-hidden className="mx-auto max-w-6xl px-5">
      <div className="lp-ruler flex items-end justify-between border-b border-line-strong pb-px">
        {marks.map((m) => (
          <span
            key={m}
            className={`w-px ${m === 10 ? "h-8 bg-rio" : m % 5 === 0 ? "h-5 bg-ink-3" : "h-2.5 bg-line-strong"}`}
            style={{ "--i": m } as React.CSSProperties}
          />
        ))}
      </div>
    </div>
  );
}

/* ——— Para quem ——— */

function Roles() {
  const roles: Role[] = [
    {
      key: "estudante",
      label: "Estudante",
      title: "Tudo o que precisa saber do seu curso, a qualquer hora.",
      points: [
        "As notas de cada disciplina assim que a pauta é publicada, na época normal, de recurso ou especial.",
        "O horário da semana e as datas das frequências e dos exames, prontos a imprimir.",
        "As presenças por disciplina, com aviso antes de chegar ao limite, e o pedido para justificar uma falta.",
        "As propinas com a referência de cada prestação, os recibos e os pedidos de declarações e certificados.",
      ],
      preview: <StudentPreview />,
    },
    {
      key: "docente",
      label: "Docente",
      title: "Menos papel entre a aula e a pauta.",
      points: [
        "A chamada aula a aula, num ecrã que funciona no telemóvel.",
        "As notas das suas turmas, guardadas como rascunho até submeter a pauta.",
        "O seu horário em todas as turmas, as provas e as vigilâncias.",
        "As horas em que não pode dar aulas, para o horário as respeitar.",
      ],
      preview: <RollPreview />,
    },
    {
      key: "secretaria",
      label: "Secretaria Académica",
      title: "Do registo do estudante à pauta publicada.",
      points: [
        "Matrículas uma a uma ou por ficheiro, e a renovação de turmas inteiras com o ano sugerido a cada estudante.",
        "Validar e publicar pautas, e abrir o recurso e a época especial.",
        "Horários, salas e vigilantes sem sobreposições, com as datas de exame.",
        "Declarações e certificados com um código que qualquer pessoa pode verificar.",
      ],
      preview: <SheetPreview />,
    },
    {
      key: "tesouraria",
      label: "Tesouraria",
      title: "Cada kwanza registado, cada recibo verificável.",
      points: [
        "Pagamentos em numerário, TPA, transferência ou Multicaixa Express, com recibo numerado.",
        "Anulações sempre com motivo, e o fecho de caixa do dia.",
        "As dívidas por estudante, exportáveis em CSV.",
        "Multas por atraso e lembretes enviados aos estudantes automaticamente.",
      ],
      preview: <ReceiptPreview />,
    },
  ];
  return (
    <section id="para-quem" className="lp-section mx-auto max-w-6xl px-5 py-24 sm:py-32">
      <div className="lp-reveal max-w-2xl">
        <p className="eyebrow">Para quem</p>
        <h2 className="mt-4 font-display text-[clamp(34px,4.6vw,54px)] leading-[1.04] tracking-[-0.02em]">
          Cada pessoa vê o que lhe diz respeito, <span className="text-rio italic">e nada mais.</span>
        </h2>
      </div>
      <div className="lp-reveal mt-12">
        <RoleTabs roles={roles} />
      </div>
    </section>
  );
}

function PreviewFrame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="card overflow-hidden shadow-float">
      <div className="flex items-center gap-1.5 border-b border-line bg-canvas/60 px-4 py-3">
        <span className="size-2.5 rounded-full bg-line-strong" />
        <span className="size-2.5 rounded-full bg-line-strong" />
        <span className="size-2.5 rounded-full bg-line-strong" />
        <span className="ml-3 text-[12px] font-medium text-ink-3">{title}</span>
      </div>
      <div className="p-5">{children}</div>
    </div>
  );
}

function StudentPreview() {
  const rows: [string, number][] = [
    ["Álgebra Linear", 15],
    ["Programação I", 17],
    ["Estatística", 14],
    ["Física Geral", 8],
  ];
  return (
    <PreviewFrame title="Notas">
      <ul className="grid gap-4">
        {rows.map(([name, g], i) => (
          <li key={name} className="grid grid-cols-[1fr_auto] items-center gap-x-4 gap-y-1.5">
            <span className="text-[14px] font-medium">{name}</span>
            <span className={`font-display text-[22px] leading-none tabular ${g >= 10 ? "text-ink" : "text-fail"}`}>{g}</span>
            <span className="relative col-span-2 h-1.5 rounded-full bg-sunken">
              <span
                className="lp-bar absolute inset-y-0 left-0 rounded-full"
                style={{ width: `${g * 5}%`, background: g >= 10 ? "var(--color-pass)" : "var(--color-fail)", animationDelay: `${200 + i * 90}ms` }}
              />
              <span className="absolute -top-1 left-1/2 h-3.5 w-px bg-ink-2" />
            </span>
          </li>
        ))}
      </ul>
    </PreviewFrame>
  );
}

function RollPreview() {
  const rows: [string, "P" | "F" | "A"][] = [
    ["Adilson Cabral", "P"],
    ["Beatriz Quintas", "P"],
    ["Celso Mbala", "A"],
    ["Délcia Pedro", "F"],
  ];
  const tone = { P: "bg-pass text-white", F: "bg-fail text-white", A: "bg-warn text-white" };
  return (
    <PreviewFrame title="Chamada · Segunda, 08:00">
      <ul className="divide-y divide-line">
        {rows.map(([name, mark], i) => (
          <li key={name} className="flex items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
            <span className="text-[14px]">{name}</span>
            <span className="flex gap-1">
              {(["P", "A", "F"] as const).map((m) => (
                <span
                  key={m}
                  className={`grid size-7 place-items-center rounded-[8px] text-[12px] font-semibold ${m === mark ? `lp-pop ${tone[m]}` : "bg-sunken text-ink-3"}`}
                  style={m === mark ? { animationDelay: `${250 + i * 110}ms` } : undefined}
                >
                  {m}
                </span>
              ))}
            </span>
          </li>
        ))}
      </ul>
      <p className="mt-4 text-[12px] text-ink-3">P presente · A atraso · F falta</p>
    </PreviewFrame>
  );
}

function SheetPreview() {
  const steps = ["Rascunho", "Submetida", "Validada", "Publicada"];
  return (
    <PreviewFrame title="Pauta · Estatística">
      <ol className="grid grid-cols-4 gap-2">
        {steps.map((s, i) => (
          <li key={s} className="grid gap-2">
            <span className="h-1.5 overflow-hidden rounded-full bg-sunken">
              <span className="lp-bar block h-full rounded-full bg-rio" style={{ animationDelay: `${150 + i * 220}ms` }} />
            </span>
            <span className={`text-[12px] font-medium ${i === steps.length - 1 ? "text-rio" : "text-ink-2"}`}>{s}</span>
          </li>
        ))}
      </ol>
      <div className="mt-5 grid gap-2 rounded-[12px] border border-line p-3 text-[13px]">
        <div className="flex justify-between text-ink-3">
          <span>Estudantes</span>
          <span className="tabular">42</span>
        </div>
        <div className="flex justify-between">
          <span>Aprovados</span>
          <span className="font-semibold text-pass tabular">36</span>
        </div>
        <div className="flex justify-between">
          <span>Para recurso</span>
          <span className="font-semibold text-fail tabular">6</span>
        </div>
      </div>
    </PreviewFrame>
  );
}

function ReceiptPreview() {
  return (
    <PreviewFrame title="Recibo">
      <div className="flex items-start justify-between gap-4 border-b border-dashed border-line-strong pb-4">
        <div>
          <p className="text-[12px] text-ink-3">Recebemos de</p>
          <p className="text-[15px] font-semibold">Edvânia M. Sebastião</p>
        </div>
        <p className="font-mono text-[12px] text-ink-3">RC-2026/00042</p>
      </div>
      <div className="flex items-baseline justify-between py-4">
        <span className="text-[14px] text-ink-2">Propina de Novembro</span>
        <span className="font-display text-[26px] tabular">48 500,00 Kz</span>
      </div>
      <div className="flex items-center justify-between gap-3 rounded-[10px] bg-rio-soft px-3 py-2.5">
        <span className="text-[11px] font-semibold tracking-wide text-rio uppercase">Código de verificação</span>
        <span className="font-mono text-[12px] tracking-wider text-rio-deep">3F9A-0C1B-77DE-42B1</span>
      </div>
    </PreviewFrame>
  );
}

/* ——— O ano lectivo ——— */

const YEAR = [
  { t: "Matrícula", d: "A Secretaria regista-o e entrega o código para activar a conta." },
  { t: "Aulas e presenças", d: "O docente faz a chamada; vê as suas presenças por disciplina." },
  { t: "Frequências e exames", d: "As datas e as salas aparecem no horário, com aviso de cada mudança." },
  { t: "Pauta publicada", d: "Submetida pelo docente, validada e publicada pela Secretaria." },
  { t: "Recurso", d: "Quem não teve aprovação faz o exame de recurso; a nota aparece na mesma página." },
  { t: "Renovação", d: "A matrícula passa ao ano seguinte, com as novas propinas." },
];

function Year() {
  return (
    <section id="ano-lectivo" className="lp-section border-y border-line bg-surface">
      <div className="mx-auto max-w-6xl px-5 py-24 sm:py-32">
        <div className="lp-reveal max-w-2xl">
          <p className="eyebrow">O ano lectivo</p>
          <h2 className="mt-4 font-display text-[clamp(34px,4.6vw,54px)] leading-[1.04] tracking-[-0.02em]">
            Um ano inteiro, <span className="text-rio italic">passo a passo.</span>
          </h2>
          <p className="mt-5 text-[17px] leading-relaxed text-ink-2">Cada etapa fica no portal à vista de quem precisa dela, e cada pessoa é avisada quando é a sua vez.</p>
        </div>

        <ol className="lp-steps relative mt-16 grid gap-10 md:grid-cols-3 md:gap-x-8 md:gap-y-14 lg:grid-cols-6 lg:gap-6">
          <span aria-hidden className="absolute top-[15px] right-0 left-0 hidden h-0.5 -translate-y-px rounded-full bg-line-strong lg:block">
            <span className="lp-steps-fill absolute inset-0 bg-rio" />
          </span>
          <span aria-hidden className="absolute top-4 bottom-4 left-[15px] w-0.5 -translate-x-px rounded-full bg-line-strong md:hidden">
            <span className="lp-steps-fill-v absolute inset-0 bg-rio" />
          </span>
          {YEAR.map((s, i) => (
            <li key={s.t} className="lp-reveal relative grid content-start gap-3 pl-12 md:pl-0">
              <span className="absolute top-0 left-0 grid size-[31px] place-items-center rounded-full border border-line-strong bg-surface font-mono text-[12px] text-rio md:static">
                {i + 1}
              </span>
              <h3 className="text-[16px] font-semibold">{s.t}</h3>
              <p className="text-[14px] leading-relaxed text-ink-2">{s.d}</p>
            </li>
          ))}
        </ol>
      </div>
    </section>
  );
}

/* ——— Verificar ——— */

function Verify() {
  return (
    <section id="verificar" className="lp-section mx-auto max-w-6xl px-5 py-24 sm:py-32">
      <div className="grid items-center gap-10 lg:grid-cols-[1fr_1fr] lg:gap-16">
        <div className="lp-reveal">
          <span className="grid size-12 place-items-center rounded-[14px] bg-rio-soft text-rio">
            <ShieldCheck className="size-6" aria-hidden />
          </span>
          <h2 className="mt-6 font-display text-[clamp(32px,4.2vw,48px)] leading-[1.05] tracking-[-0.02em]">
            Um recibo ou uma declaração é <span className="text-rio italic">verdadeiro?</span>
          </h2>
          <p className="mt-5 max-w-lg text-[17px] leading-relaxed text-ink-2">
            Cada recibo da Tesouraria e cada declaração ou certificado da Secretaria traz um código único. Escreva-o aqui: vê o que a universidade
            tem registado, sem precisar de conta. Útil para empregadores, bolsas e embaixadas.
          </p>
        </div>
        <div className="lp-reveal card p-6 shadow-float sm:p-8">
          <VerifyForm />
          <p className="mt-5 border-t border-line pt-4 text-[13px] leading-relaxed text-ink-3">
            A verificação mostra só o necessário para confirmar o papel. O número de estudante, o BI e o curso nunca aparecem.
          </p>
        </div>
      </div>
    </section>
  );
}

/* ——— Perguntas ——— */

const FAQ = [
  {
    q: "Ainda não tenho palavra-passe. Como entro pela primeira vez?",
    a: "Na matrícula, a Secretaria Académica entrega-lhe uma folha com o número de estudante e um código de activação. Abra «Primeiro acesso», confirme quem é e escolha a sua palavra-passe. O código vale 72 horas e só serve uma vez.",
  },
  {
    q: "Esqueci-me da palavra-passe.",
    a: "Peça à Secretaria Académica um novo código para repor o acesso e use-o em «Primeiro acesso». Docentes e funcionários pedem-no à administração do portal.",
  },
  {
    q: "Quando aparecem as minhas notas?",
    a: "Quando a pauta da disciplina é publicada: o docente lança e submete as notas, a Secretaria valida e publica. Até lá, não aparecem no seu portal.",
  },
  {
    q: "Como pago as propinas?",
    a: "Na Tesouraria, em numerário ou com cartão Multicaixa, e recebe o recibo na hora. Também pode pagar por transferência, depósito ou Multicaixa Express, para a conta da universidade que aparece em «Propinas» no portal, e entregar o comprovativo na Tesouraria. Indique sempre a referência da prestação, que está no portal; o recibo aparece em «Pagamentos» quando o pagamento for registado.",
  },
  {
    q: "Posso usar o portal no telemóvel?",
    a: "Sim. Todas as páginas se adaptam ao ecrã do telemóvel, e os horários, os recibos e os documentos podem ser impressos a partir do computador.",
  },
];

function Questions() {
  return (
    <section id="perguntas" className="lp-section border-t border-line bg-surface">
      <div className="mx-auto grid max-w-6xl gap-12 px-5 py-24 sm:py-32 lg:grid-cols-[0.8fr_1.2fr] lg:gap-16">
        <div className="lp-reveal">
          <p className="eyebrow">Perguntas frequentes</p>
          <h2 className="mt-4 font-display text-[clamp(34px,4.6vw,54px)] leading-[1.04] tracking-[-0.02em]">Antes de entrar</h2>
          <p className="mt-5 text-[17px] leading-relaxed text-ink-2">As dúvidas que chegam mais vezes à secretaria. As outras, a Secretaria Académica responde.</p>
          <ul className="mt-10 grid grid-cols-2 gap-3 text-[13px]">
            {[
              ["0 a 20", "valores, aprovação a 10"],
              ["Kz", "montantes em kwanzas"],
              ["DD/MM/AAAA", "datas como em Angola"],
              ["Luanda", "horas sempre na hora local"],
            ].map(([big, small]) => (
              <li key={big} className="rounded-[14px] border border-line bg-canvas px-4 py-3">
                <span className="block font-display text-[19px] leading-tight text-ink sm:text-[22px]">{big}</span>
                <span className="text-ink-3">{small}</span>
              </li>
            ))}
          </ul>
        </div>
        <div className="lp-reveal divide-y divide-line border-y border-line">
          {FAQ.map((f) => (
            <details key={f.q} className="lp-faq group">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-6 py-5 text-[17px] font-semibold transition-colors hover:text-rio [&::-webkit-details-marker]:hidden">
                {f.q}
                <span className="grid size-8 shrink-0 place-items-center rounded-full border border-line bg-surface transition-transform duration-300 ease-[var(--ease-out-soft)] group-open:rotate-180">
                  <ChevronDown className="size-4" aria-hidden />
                </span>
              </summary>
              <p className="max-w-2xl pr-10 pb-6 text-[16px] leading-relaxed text-ink-2">{f.a}</p>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}

/* ——— Fecho ——— */

function Closing() {
  return (
    <section className="mx-auto max-w-6xl px-5 py-24 sm:py-32">
      <div className="lp-reveal relative overflow-hidden rounded-[28px] bg-rio px-6 py-16 text-center text-white sm:px-12 sm:py-20">
        <div aria-hidden className="lp-closing-ruler pointer-events-none absolute inset-x-0 bottom-0 flex h-16 items-end justify-between px-6 opacity-30 sm:px-12">
          {Array.from({ length: 41 }, (_, i) => (
            <span key={i} className={`w-px bg-white ${i === 20 ? "h-10" : i % 10 === 0 ? "h-6" : "h-3"}`} />
          ))}
        </div>
        <h2 className="relative font-display text-[clamp(34px,5vw,60px)] leading-[1.02] tracking-[-0.02em]">
          O seu ano lectivo <span className="italic">começa aqui.</span>
        </h2>
        <p className="relative mx-auto mt-5 max-w-md text-[17px] leading-relaxed text-white/80">Entre com o seu email institucional, ou use o código da matrícula no primeiro acesso.</p>
        <div className="relative mt-9 flex flex-wrap justify-center gap-3">
          <Link href="/entrar" className="btn lp-cta h-12 bg-white px-6 text-[15px] text-rio-deep hover:bg-rio-soft">
            Entrar no portal <ArrowRight className="lp-cta-arrow size-4" aria-hidden />
          </Link>
          <Link href="/ativar" className="btn h-12 border border-white/35 px-5 text-[15px] text-white hover:bg-white/10">
            Primeiro acesso
          </Link>
        </div>
      </div>
    </section>
  );
}

function Footer() {
  return (
    <footer className="border-t border-line">
      <div className="mx-auto flex max-w-6xl flex-col gap-4 px-5 py-8 text-[13px] text-ink-3 sm:flex-row sm:items-center sm:justify-between">
        <p>
          <span className="font-display text-[17px] text-ink">UniversityOS</span> · Portal académico
        </p>
        <nav aria-label="Ligações">
          <ul className="flex flex-wrap gap-x-5 gap-y-2">
            <li>
              <Link href="/entrar" className="hover:text-ink">
                Entrar
              </Link>
            </li>
            <li>
              <Link href="/ativar" className="hover:text-ink">
                Primeiro acesso
              </Link>
            </li>
            <li>
              <Link href="/verificar" className="hover:text-ink">
                Verificar documento
              </Link>
            </li>
          </ul>
        </nav>
      </div>
    </footer>
  );
}
