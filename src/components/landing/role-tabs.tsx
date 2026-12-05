"use client";

import { useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Check } from "lucide-react";

export type Role = {
  key: string;
  label: string;
  title: string;
  points: string[];
  preview: ReactNode;
};

/**
 * "Para quem": one tab per kind of person, each with what they do in the
 * portal and a small picture of it. Arrow keys move between tabs (WAI-ARIA tabs).
 */
export function RoleTabs({ roles }: { roles: Role[] }) {
  const [active, setActive] = useState(0);
  const tabs = useRef<(HTMLButtonElement | null)[]>([]);
  const [bar, setBar] = useState<{ left: number; width: number } | null>(null);

  useLayoutEffect(() => {
    const measure = () => {
      const el = tabs.current[active];
      if (el) setBar({ left: el.offsetLeft, width: el.offsetWidth });
    };
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, [active]);

  const choose = (i: number) => {
    setActive(i);
    tabs.current[i]?.focus();
    tabs.current[i]?.scrollIntoView({ block: "nearest", inline: "nearest" });
  };
  const onKey = (e: KeyboardEvent) => {
    const last = roles.length - 1;
    if (e.key === "ArrowRight") choose(active === last ? 0 : active + 1);
    else if (e.key === "ArrowLeft") choose(active === 0 ? last : active - 1);
    else if (e.key === "Home") choose(0);
    else if (e.key === "End") choose(last);
    else return;
    e.preventDefault();
  };

  const role = roles[active];
  return (
    <div>
      <div className="-mx-5 overflow-x-auto px-5 pb-1 [scrollbar-width:none] sm:mx-0 sm:px-0">
        <div role="tablist" aria-label="Para quem" onKeyDown={onKey} className="relative inline-flex gap-1 rounded-full border border-line bg-surface p-1 shadow-card">
          {bar && (
            <span
              aria-hidden
              className="absolute inset-y-1 rounded-full bg-rio transition-[left,width] duration-500 ease-[var(--ease-out-soft)]"
              style={{ left: bar.left, width: bar.width }}
            />
          )}
          {roles.map((r, i) => (
            <button
              key={r.key}
              ref={(el) => {
                tabs.current[i] = el;
              }}
              role="tab"
              id={`tab-${r.key}`}
              aria-selected={i === active}
              aria-controls={`painel-${r.key}`}
              tabIndex={i === active ? 0 : -1}
              onClick={() => setActive(i)}
              className={`relative z-10 h-10 rounded-full px-4 text-[14px] font-semibold whitespace-nowrap transition-colors duration-300 ${
                i === active ? "text-white" : "text-ink-2 hover:text-ink"
              } ${!bar && i === active ? "bg-rio" : ""}`}
            >
              {r.label}
            </button>
          ))}
        </div>
      </div>

      <div
        key={role.key}
        role="tabpanel"
        id={`painel-${role.key}`}
        aria-labelledby={`tab-${role.key}`}
        tabIndex={0}
        className="mt-8 grid items-center gap-8 rounded-[24px] focus-visible:outline-offset-4 lg:grid-cols-[1fr_1.05fr] lg:gap-14"
      >
        <div className="lp-panel-in">
          <h3 className="font-display text-[30px] leading-[1.1] tracking-[-0.01em] sm:text-[36px]">{role.title}</h3>
          <ul className="mt-6 grid gap-3.5">
            {role.points.map((p, i) => (
              <li key={p} className="lp-panel-in flex gap-3 text-[16px] leading-relaxed text-ink-2" style={{ animationDelay: `${80 + i * 60}ms` }}>
                <span className="mt-1 grid size-5 shrink-0 place-items-center rounded-full bg-rio-soft text-rio">
                  <Check className="size-3.5" strokeWidth={2.5} aria-hidden />
                </span>
                {p}
              </li>
            ))}
          </ul>
        </div>
        <div className="lp-panel-in" style={{ animationDelay: "120ms" }} aria-hidden>
          {role.preview}
        </div>
      </div>
    </div>
  );
}
