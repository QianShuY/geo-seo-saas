"use client";

import React from "react";

/**
 * Adapted from React Bits ShinyText — zero-JS pure CSS metallic optical sweep.
 */
export function ShinyText({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  return <span className={`shiny-text ${className}`}>{text}</span>;
}
