import { Suspense } from "react";
import { redirect } from "next/navigation";
import { getViewer, HOME_BY_ROLE } from "@/lib/auth";

async function RedirectByRole(): Promise<null> {
  const viewer = await getViewer();
  redirect(viewer ? HOME_BY_ROLE[viewer.role] : "/entrar");
}

export default function Home() {
  return (
    <Suspense fallback={null}>
      <RedirectByRole />
    </Suspense>
  );
}
