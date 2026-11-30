"use client";
import { useTheme } from "next-themes";
import type { CSSProperties } from "react";
import { Toaster as Sonner } from "sonner";

// Sonner's light "rich colour" text (green, red, amber, blue on their pale fills) is 3.1 to 4.4:1: under the 4.5:1 text
// needs. These are the same hues, darker (6.8 to 7.9:1). The dark theme's own colours already pass.
const LIGHT_TEXT = {
  "--success-text": "hsl(140, 100%, 20%)",
  "--error-text": "hsl(360, 100%, 32%)",
  "--warning-text": "hsl(31, 92%, 26%)",
  "--info-text": "hsl(210, 92%, 30%)",
} as CSSProperties;

export function Toaster() {
  const { resolvedTheme } = useTheme();
  return (
    <Sonner
      theme={(resolvedTheme as "light" | "dark" | undefined) ?? "system"}
      richColors
      closeButton
      position="bottom-right"
      style={resolvedTheme === "dark" ? undefined : LIGHT_TEXT}
    />
  );
}
