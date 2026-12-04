import Link from "next/link";

/** The public check of receipts and issued documents: no sign-in, nothing but the check itself. */
export default function VerifyLayout({ children }: LayoutProps<"/verificar">) {
  return (
    <div className="min-h-dvh px-5 py-8 sm:py-14">
      <div className="mx-auto max-w-xl">
        <header className="flex items-baseline justify-between gap-4 border-b border-line pb-4">
          <Link href="/verificar" className="font-display text-[20px] font-medium tracking-tight">
            UniversityOS
          </Link>
          <span className="eyebrow">Verificação de recibos e documentos</span>
        </header>
        <main className="pt-10">{children}</main>
        <footer className="mt-14 border-t border-line pt-4 text-[12px] leading-relaxed text-ink-3">
          Esta verificação mostra só o necessário para confirmar o papel. O número de estudante, o BI e o curso nunca aparecem aqui.
        </footer>
      </div>
    </div>
  );
}
