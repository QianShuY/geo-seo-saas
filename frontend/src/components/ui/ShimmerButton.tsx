"use client";

import React from "react";
import Link from "next/link";

interface ShimmerButtonProps {
  children: React.ReactNode;
  href?: string;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  type?: "button" | "submit" | "reset";
  disabled?: boolean;
  size?: "md" | "lg";
  className?: string;
  innerClassName?: string;
}

/**
 * Aceternity UI Moving Conic-Gradient Border × Uiverse Specular CTA Button.
 * Renders a razor-sharp rotating optical light beam around a deep obsidian glass core.
 */
export function ShimmerButton({
  children,
  href,
  onClick,
  type = "button",
  disabled = false,
  size = "md",
  className = "",
  innerClassName = "",
}: ShimmerButtonProps) {
  const sizeCls = size === "lg" ? "shimmer-btn--lg" : "";

  if (href) {
    return (
      <Link href={href} className={`shimmer-btn ${sizeCls} ${className}`}>
        <span className="shimmer-btn__beam" aria-hidden="true" />
        <span className={`shimmer-btn__inner ${innerClassName}`}>{children}</span>
      </Link>
    );
  }

  return (
    <button
      type={type}
      onClick={onClick}
      disabled={disabled}
      className={`shimmer-btn ${sizeCls} ${className}`}
    >
      <span className="shimmer-btn__beam" aria-hidden="true" />
      <span className={`shimmer-btn__inner ${innerClassName}`}>{children}</span>
    </button>
  );
}
