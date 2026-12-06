"use client";

import React, { useEffect, useRef } from "react";
import { animate, stagger } from "animejs";

/**
 * Powered by Anime.js v5: staggered optical entrance for Bento grids & dashboard sections.
 * Clears inline transform onComplete so no descendant stacking context ever lingers.
 */
export function AnimeStagger({
  children,
  className = "",
  staggerMs = 60,
  depKey,
}: {
  children: React.ReactNode;
  className?: string;
  staggerMs?: number;
  depKey?: string | number;
}) {
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const root = containerRef.current;
    if (!root) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const targets = Array.from(root.querySelectorAll<HTMLElement>("[data-stagger]"));
    if (targets.length === 0) return;

    const anim = animate(targets, {
      opacity: [0, 1],
      translateY: [14, 0],
      duration: 540,
      delay: stagger(staggerMs),
      ease: "outExpo",
      onComplete: () => {
        targets.forEach((el) => {
          el.style.transform = "";
        });
      },
    });

    return () => {
      anim.pause();
    };
  }, [staggerMs, depKey]);

  return (
    <div ref={containerRef} className={className}>
      {children}
    </div>
  );
}

/**
 * Anime.js v5 Kinetic Progress Bar with luminous leading-edge beacon for highlighted brand rows.
 */
export function KineticBar({
  percent,
  highlight = false,
  delayMs = 0,
  heightClass = "h-2",
}: {
  percent: number;
  highlight?: boolean;
  delayMs?: number;
  heightClass?: string;
}) {
  const barRef = useRef<HTMLDivElement>(null);
  const clamped = Math.max(3, Math.min(100, percent));

  useEffect(() => {
    const el = barRef.current;
    if (!el) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      el.style.width = `${clamped}%`;
      return;
    }

    const anim = animate(el, {
      width: ["0%", `${clamped}%`],
      duration: 780,
      delay: delayMs,
      ease: "outExpo",
    });

    return () => {
      anim.pause();
    };
  }, [clamped, delayMs]);

  return (
    <div className={`${heightClass} w-full overflow-hidden rounded-full bg-subtle/90 ring-1 ring-inset ring-hairline`}>
      <div
        ref={barRef}
        className={`relative h-full rounded-full ${
          highlight
            ? "bg-gradient-to-r from-blue-600 via-sky-400 to-cyan-300 shadow-[0_0_16px_rgba(56,189,248,0.6)]"
            : "bg-gradient-to-r from-slate-500/55 to-slate-400/65 dark:from-slate-600/65 dark:to-slate-500/75"
        }`}
        style={{ width: `${clamped}%` }}
      >
        {highlight && (
          <span
            aria-hidden="true"
            className="absolute right-0 top-1/2 h-2 w-2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_10px_2px_rgba(125,211,252,0.95)]"
          />
        )}
      </div>
    </div>
  );
}
