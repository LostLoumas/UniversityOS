export type ScopeOptions = { id: string; name: string; courses: { id: string; name: string }[] }[];

/** "" = whole university, "faculdade:<id>" or "curso:<id>". */
export function scopeValue(u: { scopeFacultyId?: string | null; scopeCourseId?: string | null }) {
  return u.scopeCourseId ? `curso:${u.scopeCourseId}` : u.scopeFacultyId ? `faculdade:${u.scopeFacultyId}` : "";
}

export function ScopeSelect({
  options,
  defaultValue = "",
  disabled,
  id,
}: {
  options: ScopeOptions;
  defaultValue?: string;
  disabled?: boolean;
  id?: string;
}) {
  return (
    <select id={id} name="scope" className="field" defaultValue={defaultValue} disabled={disabled}>
      <option value="">Toda a universidade</option>
      {options.map((f) => (
        <optgroup key={f.id} label={f.name}>
          <option value={`faculdade:${f.id}`}>Toda a {f.name}</option>
          {f.courses.map((c) => (
            <option key={c.id} value={`curso:${c.id}`}>
              Só o curso de {c.name}
            </option>
          ))}
        </optgroup>
      ))}
    </select>
  );
}
