"use client";

import React from "react";

/**
 * Uiverse-inspired Kinetic Orbital Radar Loader for live AI probing, crawling & generation.
 */
export function AiPulseLoader({
  title,
  subtitle,
}: {
  title: string;
  subtitle?: string;
}) {
  return (
    <div className="panel flex items-center gap-4 border-accent/25 px-5 py-4">
      <div className="relative flex h-11 w-11 shrink-0 items-center justify-center" aria-hidden="true">
        <span className="absolute inset-0 rounded-full border border-accent/20" />
        <span className="absolute inset-1.5 rounded-full border border-accent/30" />
        <span
          className="radar-sweep absolute inset-0 rounded-full"
          style={{
            background:
              "conic-gradient(from 0deg, transparent 0deg, transparent 250deg, rgba(56, 189, 248, 0.72) 360deg)",
            maskImage: "radial-gradient(circle, transparent 48%, black 52%)",
            WebkitMaskImage: "radial-gradient(circle, transparent 48%, black 52%)",
          }}
        />
        <span className="relative h-2.5 w-2.5 rounded-full bg-accent shadow-[0_0_12px_rgba(56,189,248,0.95)]">
          <span className="beacon-ring absolute inset-0 rounded-full bg-accent" />
        </span>
      </div>

      <div className="min-w-0">
        <div className="text-sm font-medium text-ink">{title}</div>
        {subtitle && <div className="mt-0.5 text-[13px] text-ink-muted">{subtitle}</div>}
      </div>
    </div>
  );
}
