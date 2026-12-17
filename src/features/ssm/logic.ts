import { tryParseJson } from "@/lib/json";

// Pure helpers for the Parameter Store screens: names, the path tree, types and values.
export const parameterHref = (base: string, name: string) => `${base}/ssm/detail?name=${encodeURIComponent(name)}`;

// A folder view of the list: `/ssm?path=/app/db` shows what is directly under it.
export const folderHref = (base: string, path: string) =>
  path ? `${base}/ssm?path=${encodeURIComponent(path)}` : `${base}/ssm`;

export const PARAMETER_TYPES = ["String", "StringList", "SecureString"] as const;
export type ParameterType = (typeof PARAMETER_TYPES)[number];

export const TYPE_HELP: Record<ParameterType, string> = {
  String: "Plain text.",
  StringList: "Comma-separated values.",
  SecureString: "Stored encrypted; the value is shown only when you ask.",
};

// Names are `/path/like/this` (or a single word): letters, digits and `. - _ /`; at most 15 levels and 1011 characters.
export function validateParameterName(name: string): string | null {
  if (!name) return "Enter a name";
  if (name.length > 1011) return "Use at most 1011 characters";
  if (!/^[A-Za-z0-9_.\-/]+$/.test(name)) return "Letters, digits and . - _ / only";
  if (name.includes("//") || name.endsWith("/")) return "Use a name like /app/db/host";
  if (name.split("/").filter(Boolean).length > 15) return "Use at most 15 levels";
  return null;
}

export type Folder = { name: string; path: string; count: number };
export type Level<T> = { folders: Folder[]; items: T[] };

const segments = (name: string) => name.split("/").filter(Boolean);
const norm = (path: string) => `/${segments(path).join("/")}`;

// What is directly under `path` ("" is the top): the folders (with how many parameters are below each) and the
// parameters whose name ends right there. A name without a leading slash counts as top level.
export function level<T extends { Name?: string }>(items: T[], path: string): Level<T> {
  const base = segments(path);
  const folders = new Map<string, Folder>();
  const here: T[] = [];
  for (const it of items) {
    const parts = segments(it.Name ?? "");
    if (parts.length === 0 || base.some((b, i) => parts[i] !== b)) continue;
    if (parts.length === base.length + 1) here.push(it);
    else if (parts.length > base.length + 1) {
      const name = parts[base.length]!;
      const f = folders.get(name) ?? { name, path: `/${[...base, name].join("/")}`, count: 0 };
      f.count++;
      folders.set(name, f);
    }
  }
  const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name);
  return {
    folders: [...folders.values()].sort(byName),
    items: here.sort((a, b) => (a.Name ?? "").localeCompare(b.Name ?? "")),
  };
}

// "/a/b/c" → [{ name: "a", path: "/a" }, { name: "b", path: "/a/b" }, …] for the breadcrumb.
export function crumbs(path: string): { name: string; path: string }[] {
  const parts = segments(path);
  return parts.map((name, i) => ({ name, path: `/${parts.slice(0, i + 1).join("/")}` }));
}

export const cleanPath = (path: string | undefined) => (path ? norm(path) : "");

// A value as shown: JSON is spread over lines, anything else is left alone. A StringList is one value per line.
export function prettyValue(value: string, type: string | undefined): { text: string; kind: "json" | "list" | "text" } {
  if (type === "StringList") return { text: value.split(",").join("\n"), kind: "list" };
  const v = tryParseJson(value);
  if (v !== null && typeof v === "object") return { text: JSON.stringify(v, null, 2), kind: "json" };
  return { text: value, kind: "text" };
}

export const mask = (s: string) => "•".repeat(Math.min(Math.max(s.length, 8), 24));

// The version a name with a selector points at: "/a/b:3" is version 3, "/a/b:prod" the label prod.
export function withSelector(name: string, selector: string | number | undefined) {
  return selector === undefined || selector === "" ? name : `${name}:${selector}`;
}
