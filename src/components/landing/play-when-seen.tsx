"use client";

import { useEffect, useRef, type ReactNode } from "react";

/**
 * Holds the animations inside until the block is on screen (on a phone the
 * hero's grade sits below the fold). Without JavaScript they simply play.
 */
export function PlayWhenSeen({ children, className = "" }: { children: ReactNode; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const box = el.getBoundingClientRect();
    if (box.top < window.innerHeight * 0.85) return;
    el.dataset.wait = "";
    const io = new IntersectionObserver(
      ([e]) => {
        if (e.isIntersecting) {
          delete el.dataset.wait;
          io.disconnect();
        }
      },
      { threshold: 0.45 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);
  return (
    <div ref={ref} className={`lp-play ${className}`}>
      {children}
    </div>
  );
}
