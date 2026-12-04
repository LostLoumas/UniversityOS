import { requirePermission } from "@/lib/auth";
import { listRooms, roomSettings } from "@/lib/dal/timetable";
import { deleteRoomAction, saveRoomAction, setRoomActiveAction } from "@/app/actions/timetable";
import { ActionForm } from "@/components/action-form";
import { FormField } from "@/components/form-field";
import { Card, CardHeader, EmptyState, PageHeader, Pill } from "@/components/ui";
import { MAX_ROOM_CAPACITY, ROOM_EQUIPMENT_LABEL, ROOM_KIND_LABEL, type RoomEquipment } from "@/lib/timetable";
import { ROOM_LABELS, TimetableTabs } from "../fields";

export const metadata = { title: "Salas · Horários e provas" };

const DONE: Record<string, string> = {
  "sala-criada": "Sala acrescentada. Já pode ser escolhida nos horários e nas provas.",
  "sala-alterada": "Sala alterada.",
  "sala-retirada": "Sala retirada. Deixa de poder ser escolhida; os horários antigos mantêm-na.",
  "sala-reactivada": "A sala voltou a poder ser escolhida.",
  "sala-apagada": "Sala apagada.",
};

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

export default async function RoomsPage({ searchParams }: PageProps<"/academico/horarios/salas">) {
  const viewer = await requirePermission("horarios.gerir");
  const params = await searchParams;
  const [rooms, settings] = await Promise.all([listRooms(viewer), roomSettings(viewer)]);
  const { mayAdd, wholeUniversity, faculties } = settings;
  const feito = typeof params.feito === "string" ? DONE[params.feito] : undefined;
  const unknown = rooms.filter((r) => r.active && r.capacity === null).length;
  const cramped = rooms.filter((r) => r.overfull > 0);

  return (
    <>
      <PageHeader
        eyebrow="Secretaria"
        title="Horários e provas"
        description="As salas, laboratórios e anfiteatros da universidade, onde ficam, quantos lugares têm, que equipamento têm e que faculdade os gere. Uma sala só pode receber aulas ou provas de disciplinas com tantos estudantes inscritos quantos os lugares."
      />
      <TimetableTabs current="salas" />

      {feito && (
        <p role="status" className="rise mb-4 rounded-[14px] border border-pass/20 bg-pass-soft px-4 py-3 text-[14px] font-medium text-pass">
          {feito}
        </p>
      )}
      {unknown > 0 && (
        <p className="mb-4 rounded-[14px] border border-warn/20 bg-warn-soft px-4 py-3 text-[14px] text-ink">
          {count(unknown, "sala não tem", "salas não têm")} o número de lugares indicado: até lá, não se verifica se a turma cabe.
        </p>
      )}
      {cramped.length > 0 && (
        <p role="alert" className="mb-4 rounded-[14px] border border-fail/20 bg-fail-soft px-4 py-3 text-[14px] text-ink">
          <strong className="font-semibold text-fail">Salas pequenas demais.</strong> Entraram mais estudantes depois de as salas serem escolhidas:{" "}
          {cramped.map((r) => `${r.name} (${count(r.overfull, "aula ou prova", "aulas ou provas")})`).join(", ")}. Mude essas marcações de sala no horário da turma.
        </p>
      )}
      {!wholeUniversity && (
        <p className="mb-4 rounded-[14px] border border-line bg-canvas px-4 py-3 text-[14px] text-ink-2">
          {faculties.length
            ? `Pode acrescentar e alterar as salas da ${faculties[0].name}. As outras salas pode escolhê-las nos horários; para as alterar, fale com quem as gere.`
            : "Pode escolher as salas nos horários; para acrescentar ou alterar uma sala, fale com quem gere os horários de toda a universidade."}
        </p>
      )}

      <div className={`grid grid-cols-[minmax(0,1fr)] gap-4 ${mayAdd ? "xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)]" : ""}`}>
        <Card className="self-start">
          {rooms.length === 0 ? (
            <EmptyState title="Ainda não há salas" />
          ) : (
            <ul className="divide-y divide-line" aria-label="Salas">
              {rooms.map((r) => (
                <li key={r.id}>
                  <details className="group px-5 py-3">
                    <summary
                      className={`flex list-none flex-wrap items-center gap-x-4 gap-y-1 [&::-webkit-details-marker]:hidden ${r.editable ? "cursor-pointer" : ""}`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className={`block font-medium ${r.active ? "" : "text-ink-3"}`}>{r.name}</span>
                        <span className="block text-[12px] text-ink-3">
                          {[ROOM_KIND_LABEL[r.kind], r.building, r.faculty ?? "Toda a universidade"].filter(Boolean).join(" · ")}
                        </span>
                        {r.equipment.length > 0 && (
                          <span className="mt-1 flex flex-wrap gap-1" aria-label="Equipamento">
                            {(r.equipment as RoomEquipment[]).map((e) => (
                              <span key={e} className="rounded-md bg-sunken px-1.5 py-0.5 text-[11px] text-ink-2">
                                {ROOM_EQUIPMENT_LABEL[e]}
                              </span>
                            ))}
                          </span>
                        )}
                      </span>
                      <span className="w-28 text-[13px] text-ink-2 tabular">
                        {r.capacity === null ? <Pill t="warn">Lugares por indicar</Pill> : count(r.capacity, "lugar", "lugares")}
                      </span>
                      <span className="w-52 text-[12px] text-ink-3">
                        {r.lessons || r.exams
                          ? [r.lessons ? count(r.lessons, "aula por semana", "aulas por semana") : null, r.exams ? count(r.exams, "prova marcada", "provas marcadas") : null]
                              .filter(Boolean)
                              .join(" · ")
                          : "Livre"}
                      </span>
                      {r.overfull > 0 && <Pill t="fail">{count(r.overfull, "marcação pequena", "marcações pequenas")}</Pill>}
                      {!r.active && <Pill t="neutral">Retirada</Pill>}
                    </summary>
                    {r.editable && (
                      <div className="mt-3 grid gap-3 rounded-xl bg-canvas px-4 py-3">
                        <ActionForm
                          action={saveRoomAction.bind(null, r.id)}
                          submitLabel="Guardar"
                          pendingLabel="A guardar…"
                          fieldLabels={ROOM_LABELS}
                          className="grid grid-cols-2 gap-3 sm:grid-cols-[1fr_1fr_8rem]"
                          footerClassName="col-span-full"
                        >
                          <RoomFields value={r} faculties={faculties} wholeUniversity={wholeUniversity} />
                        </ActionForm>
                        <div className="flex flex-wrap gap-2 border-t border-line pt-3">
                          {r.active ? (
                            <ActionForm
                              action={setRoomActiveAction.bind(null, r.id, false)}
                              submitLabel="Retirar sala"
                              pendingLabel="A retirar…"
                              variant="danger"
                              confirm={`Retirar a sala ${r.name}? Deixa de poder ser escolhida.`}
                            />
                          ) : (
                            <ActionForm action={setRoomActiveAction.bind(null, r.id, true)} submitLabel="Voltar a usar" pendingLabel="A guardar…" variant="quiet" />
                          )}
                          {!r.used && (
                            <ActionForm
                              action={deleteRoomAction.bind(null, r.id)}
                              submitLabel="Apagar"
                              pendingLabel="A apagar…"
                              variant="danger"
                              confirm={`Apagar a sala ${r.name}?`}
                            />
                          )}
                        </div>
                      </div>
                    )}
                  </details>
                </li>
              ))}
            </ul>
          )}
        </Card>

        {mayAdd && (
          <Card className="self-start">
            <CardHeader title="Acrescentar sala" subtitle="O nome como aparece no horário dos estudantes." />
            {/* Keyed by the number of rooms so the form empties once a room is added. */}
            <ActionForm
              key={rooms.length}
              action={saveRoomAction.bind(null, null)}
              submitLabel="Acrescentar sala"
              pendingLabel="A guardar…"
              fieldLabels={ROOM_LABELS}
              className="grid grid-cols-2 gap-4 px-5 pb-5"
              footerClassName="col-span-full"
            >
              <RoomFields faculties={faculties} wholeUniversity={wholeUniversity} wide />
            </ActionForm>
          </Card>
        )}
      </div>
    </>
  );
}

type RoomValue = { name: string; capacity: number | null; kind: keyof typeof ROOM_KIND_LABEL; building: string | null; facultyId: string | null; equipment: string[] };

/**
 * Name, seats, kind, building and the faculty that looks after the room.
 * Someone limited to a faculty only sees their own: their rooms are always theirs.
 * `wide`: the add form's two columns, rather than the three of a room being changed.
 */
function RoomFields({
  value,
  faculties,
  wholeUniversity,
  wide,
}: {
  value?: RoomValue;
  faculties: { id: string; name: string }[];
  wholeUniversity: boolean;
  wide?: boolean;
}) {
  return (
    <>
      <FormField label="Nome" className={wide ? "col-span-2" : "col-span-2 sm:col-span-1"}>
        <input name="name" required maxLength={60} defaultValue={value?.name} placeholder="Ex.: Sala B-12" className="field" />
      </FormField>
      <FormField label="Tipo">
        <select name="kind" defaultValue={value?.kind ?? "sala"} className="field">
          {Object.entries(ROOM_KIND_LABEL).map(([k, label]) => (
            <option key={k} value={k}>
              {label}
            </option>
          ))}
        </select>
      </FormField>
      <FormField label="Lugares">
        <input name="capacity" type="number" required min={1} max={MAX_ROOM_CAPACITY} defaultValue={value?.capacity ?? undefined} className="field" />
      </FormField>
      <FormField label="Edifício" required={false} className={wide ? "" : "col-span-2 sm:col-span-1"}>
        <input name="building" maxLength={60} defaultValue={value?.building ?? ""} placeholder="Ex.: Bloco B" className="field" />
      </FormField>
      <FormField label="Faculdade" className={wide ? "" : "col-span-2"}>
        {wholeUniversity ? (
          <select name="facultyId" defaultValue={value?.facultyId ?? ""} className="field">
            <option value="">Toda a universidade</option>
            {faculties.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}
              </option>
            ))}
          </select>
        ) : (
          <>
            <input type="hidden" name="facultyId" value={faculties[0]?.id ?? ""} />
            <p className="field flex items-center bg-sunken text-ink-2">{faculties[0]?.name}</p>
          </>
        )}
      </FormField>
      <fieldset className="col-span-full">
        <legend className="mb-1.5 text-[13px] font-semibold text-ink-2">
          Equipamento <span className="font-normal text-ink-3">(opcional)</span>
        </legend>
        <div className="grid gap-x-3 gap-y-1 sm:grid-cols-2">
          {(Object.entries(ROOM_EQUIPMENT_LABEL) as [RoomEquipment, string][]).map(([k, label]) => (
            <label key={k} className="flex items-center gap-2 text-[13px]">
              <input type="checkbox" name="equipment" value={k} defaultChecked={value?.equipment.includes(k)} className="size-4 accent-rio" />
              {label}
            </label>
          ))}
        </div>
      </fieldset>
    </>
  );
}
