import { Segmented } from "@/components/ui";

const TABS = [
  { key: "geral", href: "/admin/definicoes", label: "Geral" },
  { key: "documentos", href: "/admin/definicoes/documentos", label: "Documentos" },
];

/** The administrator's settings: the general ones, and the documents students ask for. */
export function SettingsTabs({ current }: { current: "geral" | "documentos" }) {
  return <Segmented active={current} items={TABS} />;
}
