import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getViewer, HOME_BY_ROLE } from "@/lib/auth";
import { Landing } from "@/components/landing/landing";

export const metadata = {
  title: { absolute: "UniversityOS · Portal académico" },
  description: "Notas e pautas, horários, presenças e propinas num só portal. Primeiro acesso com o código da matrícula, e verificação pública de recibos e documentos.",
};

/** Someone signed in goes straight to their area; everyone else sees the front page. */
async function FrontDoor() {
  const viewer = await getViewer();
  if (viewer) redirect(HOME_BY_ROLE[viewer.role]);
  return <Landing />;
}

export default function Home() {
  return (
    <Suspense fallback={null}>
      <FrontDoor />
    </Suspense>
  );
}
