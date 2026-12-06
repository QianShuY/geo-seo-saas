"use client";

import React, { useEffect, useRef, useState } from "react";
import { animate } from "animejs";

export function ScoreGauge({
  score,
  label,
  size = 104,
  dark = false,
}: {
  score: number;
  label: string;
  size?: number;
  dark?: boolean;
}) {
  const clamped = Math.max(0, Math.min(100, Math.round(score || 0)));
  const stroke = 6.5;
  const radius = (size - stroke - 4) / 2;
  const circ = 2 * Math.PI * radius;
  const targetOffset = circ - (clamped / 100) * circ;

  const circleRef = useRef<SVGCircleElement>(null);
  const [displayScore, setDisplayScore] = useState(clamped);

  const color =
    clamped >= 75
      ? dark
        ? "#34D399"
        : "#10B981"
      : clamped >= 50
      ? dark
        ? "#FBBF24"
        : "#F59E0B"
      : dark
      ? "#FB7185"
      : "#E11D48";

  const glowColor =
    clamped >= 75
      ? "rgba(52, 211, 153, 0.45)"
      : clamped >= 50
      ? "rgba(251, 191, 36, 0.42)"
      : "rgba(251, 113, 133, 0.45)";

  useEffect(() => {
    const circle = circleRef.current;
    if (!circle) return;

    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      circle.style.strokeDashoffset = `${targetOffset}`;
      setDisplayScore(clamped);
      return;
    }

    const animArc = animate(circle, {
      strokeDashoffset: [circ, targetOffset],
      duration: 920,
      ease: "outExpo",
    });

    const counter = { val: 0 };
    const animNum = animate(counter, {
      val: clamped,
      duration: 860,
      ease: "outExpo",
      onUpdate: () => setDisplayScore(Math.round(counter.val)),
    });

    return () => {
      animArc.pause();
      animNum.pause();
    };
  }, [clamped, circ, targetOffset]);

  return (
    <div className="flex flex-col items-center">
      <div className="relative" style={{ width: size, height: size }}>
        <svg width={size} height={size} className="-rotate-90 overflow-visible">
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={dark ? "rgba(255,255,255,0.09)" : "var(--border-hairline)"}
            strokeWidth={stroke}
          />
          <circle
            ref={circleRef}
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke={color}
            strokeWidth={stroke}
            strokeDasharray={circ}
            strokeDashoffset={targetOffset}
            strokeLinecap="round"
            style={{
              filter: `drop-shadow(0 0 8px ${glowColor})`,
            }}
          />
        </svg>
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <span
            className={`text-2xl font-semibold tracking-tight tabular-nums ${
              dark ? "text-white" : "text-ink"
            }`}
          >
            {displayScore}
          </span>
        </div>
      </div>
      <span
        className={`mt-2.5 text-[13px] font-medium ${
          dark ? "text-slate-300" : "text-ink-muted"
        }`}
      >
        {label}
      </span>
    </div>
  );
}
