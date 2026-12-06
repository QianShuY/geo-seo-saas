"use client";

import React, { useRef, useCallback, useEffect, type ReactNode } from "react";

interface BorderGlowProps {
  children?: ReactNode;
  className?: string;
  innerClassName?: string;
  edgeSensitivity?: number;
  glowColor?: string;
  borderRadius?: number;
  glowRadius?: number;
  glowIntensity?: number;
  coneSpread?: number;
  animated?: boolean;
  colors?: string[];
  fillOpacity?: number;
  backgroundColor?: string;
}

function parseHSL(hslStr: string): { h: number; s: number; l: number } {
  const match = hslStr.match(/([\d.]+)\s*([\d.]+)%?\s*([\d.]+)%?/);
  if (!match) return { h: 202, s: 94, l: 64 };
  return { h: parseFloat(match[1]), s: parseFloat(match[2]), l: parseFloat(match[3]) };
}

function buildGlowVars(glowColor: string, intensity: number): Record<string, string> {
  const { h, s, l } = parseHSL(glowColor);
  const base = `${h}deg ${s}% ${l}%`;
  const opacities = [100, 60, 50, 40, 30, 20, 10];
  const keys = ["", "-60", "-50", "-40", "-30", "-20", "-10"];
  const vars: Record<string, string> = {};
  for (let i = 0; i < opacities.length; i++) {
    vars[`--glow-color${keys[i]}`] = `hsl(${base} / ${Math.min(opacities[i] * intensity, 100)}%)`;
  }
  return vars;
}

const GRADIENT_POSITIONS = ["80% 55%", "69% 34%", "8% 6%", "41% 38%", "86% 85%", "82% 18%", "51% 4%"];
const GRADIENT_KEYS = [
  "--gradient-one",
  "--gradient-two",
  "--gradient-three",
  "--gradient-four",
  "--gradient-five",
  "--gradient-six",
  "--gradient-seven",
];
const COLOR_MAP = [0, 1, 2, 0, 1, 2, 1];

function buildGradientVars(colors: string[]): Record<string, string> {
  const vars: Record<string, string> = {};
  for (let i = 0; i < 7; i++) {
    const c = colors[Math.min(COLOR_MAP[i], colors.length - 1)];
    vars[GRADIENT_KEYS[i]] = `radial-gradient(at ${GRADIENT_POSITIONS[i]}, ${c} 0px, transparent 52%)`;
  }
  vars["--gradient-base"] = `linear-gradient(${colors[0]} 0 100%)`;
  return vars;
}

function easeOutCubic(x: number) {
  return 1 - Math.pow(1 - x, 3);
}
function easeInCubic(x: number) {
  return x * x * x;
}

interface AnimateOpts {
  start?: number;
  end?: number;
  duration?: number;
  delay?: number;
  ease?: (t: number) => number;
  onUpdate: (v: number) => void;
  onEnd?: () => void;
}

function animateValue({
  start = 0,
  end = 100,
  duration = 1000,
  delay = 0,
  ease = easeOutCubic,
  onUpdate,
  onEnd,
}: AnimateOpts) {
  let cancelled = false;
  const timer = setTimeout(() => {
    const t0 = performance.now();
    function tick() {
      if (cancelled) return;
      const elapsed = performance.now() - t0;
      const t = Math.min(elapsed / duration, 1);
      onUpdate(start + (end - start) * ease(t));
      if (t < 1) requestAnimationFrame(tick);
      else if (onEnd) onEnd();
    }
    requestAnimationFrame(tick);
  }, delay);
  return () => {
    cancelled = true;
    clearTimeout(timer);
  };
}

/**
 * Adapted from React Bits BorderGlow (zero WebGL overhead — pure CSS conic mask + pointer angle).
 * Tuned to XingShu GEO's Optical Sapphire × Ice-Cyan palette.
 */
export function BorderGlow({
  children,
  className = "",
  innerClassName = "",
  edgeSensitivity = 26,
  glowColor = "200 94 64",
  borderRadius = 16,
  glowRadius = 32,
  glowIntensity = 0.85,
  coneSpread = 26,
  animated = false,
  colors = ["#38BDF8", "#3B82F6", "#6366F1"],
  fillOpacity = 0.14,
  backgroundColor,
}: BorderGlowProps) {
  const cardRef = useRef<HTMLDivElement>(null);

  const handlePointerMove = useCallback((e: React.PointerEvent<HTMLDivElement>) => {
    const card = cardRef.current;
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const cx = rect.width / 2;
    const cy = rect.height / 2;
    const dx = x - cx;
    const dy = y - cy;

    const kx = dx !== 0 ? cx / Math.abs(dx) : Infinity;
    const ky = dy !== 0 ? cy / Math.abs(dy) : Infinity;
    const edge = Math.min(Math.max(1 / Math.min(kx, ky), 0), 1);

    let degrees = 0;
    if (dx !== 0 || dy !== 0) {
      degrees = Math.atan2(dy, dx) * (180 / Math.PI) + 90;
      if (degrees < 0) degrees += 360;
    }

    card.style.setProperty("--edge-proximity", `${(edge * 100).toFixed(2)}`);
    card.style.setProperty("--cursor-angle", `${degrees.toFixed(2)}deg`);
  }, []);

  useEffect(() => {
    if (!animated || !cardRef.current) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;

    const card = cardRef.current;
    const angleStart = 115;
    const angleEnd = 460;
    card.classList.add("sweep-active");
    card.style.setProperty("--cursor-angle", `${angleStart}deg`);

    const c1 = animateValue({
      duration: 450,
      onUpdate: (v) => card.style.setProperty("--edge-proximity", `${v}`),
    });
    const c2 = animateValue({
      ease: easeInCubic,
      duration: 1100,
      end: 50,
      onUpdate: (v) =>
        card.style.setProperty("--cursor-angle", `${(angleEnd - angleStart) * (v / 100) + angleStart}deg`),
    });
    const c3 = animateValue({
      ease: easeOutCubic,
      delay: 1100,
      duration: 1400,
      start: 50,
      end: 100,
      onUpdate: (v) =>
        card.style.setProperty("--cursor-angle", `${(angleEnd - angleStart) * (v / 100) + angleStart}deg`),
    });
    const c4 = animateValue({
      ease: easeInCubic,
      delay: 2100,
      duration: 900,
      start: 100,
      end: 0,
      onUpdate: (v) => card.style.setProperty("--edge-proximity", `${v}`),
      onEnd: () => card.classList.remove("sweep-active"),
    });

    return () => {
      c1();
      c2();
      c3();
      c4();
      card.classList.remove("sweep-active");
    };
  }, [animated]);

  const styleVars: Record<string, string | number> = {
    "--edge-sensitivity": edgeSensitivity,
    "--border-radius": `${borderRadius}px`,
    "--glow-padding": `${glowRadius}px`,
    "--cone-spread": coneSpread,
    "--fill-opacity": fillOpacity,
    ...buildGlowVars(glowColor, glowIntensity),
    ...buildGradientVars(colors),
  };

  if (backgroundColor) {
    styleVars["--border-glow-bg"] = backgroundColor;
    styleVars["background"] = backgroundColor;
  }

  return (
    <div
      ref={cardRef}
      onPointerMove={handlePointerMove}
      className={`border-glow-card ${className}`}
      style={styleVars as React.CSSProperties}
    >
      <span className="edge-light" aria-hidden="true" />
      <div className={`border-glow-inner ${innerClassName}`}>{children}</div>
    </div>
  );
}
