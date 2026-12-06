"use client";

import React from "react";
import { Moon, Sun } from "lucide-react";
import { useTheme } from "@/lib/theme-context";

/**
 * Uiverse-inspired tactile glass pill switch for Dark Obsidian <-> Daylight Optics.
 */
export function ThemeTogglePill() {
  const { theme, toggleTheme } = useTheme();
  const isDark = theme === "dark";

  return (
    <button
      type="button"
      onClick={toggleTheme}
      role="switch"
      aria-checked={isDark}
      aria-label={isDark ? "切换浅色光学模式" : "切换黑曜石暗夜模式"}
      title={isDark ? "切换为浅色模式" : "切换为黑曜石暗夜模式"}
      className="relative inline-flex h-7 w-[52px] shrink-0 items-center rounded-full border border-hairline-strong bg-subtle p-0.5 cursor-pointer"
      style={{
        boxShadow: isDark
          ? "inset 0 1px 4px rgba(0,0,0,0.6), 0 0 14px -4px rgba(56,189,248,0.35)"
          : "inset 0 1px 3px rgba(15,23,42,0.12)",
        transition: "box-shadow 220ms ease, background-color 220ms ease",
      }}
    >
      <span className="flex w-full items-center justify-between px-1.5 text-ink-subtle" aria-hidden="true">
        <Sun className="h-3 w-3 opacity-60" />
        <Moon className="h-3 w-3 opacity-60" />
      </span>
      <span
        className={`absolute top-0.5 flex h-5 w-5 items-center justify-center rounded-full ${
          isDark
            ? "translate-x-[24px] bg-gradient-to-b from-sky-400 to-blue-600 text-white shadow-[0_0_12px_rgba(56,189,248,0.85)]"
            : "translate-x-0 bg-gradient-to-b from-amber-300 to-amber-500 text-slate-950 shadow-[0_2px_8px_rgba(245,158,11,0.5)]"
        }`}
        style={{ transition: "transform 260ms cubic-bezier(0.22, 1, 0.36, 1), background 200ms ease" }}
      >
        {isDark ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}
      </span>
    </button>
  );
}
