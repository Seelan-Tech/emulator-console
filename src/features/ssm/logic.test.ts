import { describe, expect, it } from "vitest";

import {
  cleanPath,
  crumbs,
  folderHref,
  level,
  mask,
  parameterHref,
  prettyValue,
  validateParameterName,
  withSelector,
} from "./logic";

const P = (...names: string[]) => names.map((Name) => ({ Name }));

describe("names and links", () => {
  it("encodes the name, slashes included", () => {
    expect(parameterHref("/t/1", "/app/db")).toBe("/t/1/ssm/detail?name=%2Fapp%2Fdb");
    expect(folderHref("/t/1", "/app")).toBe("/t/1/ssm?path=%2Fapp");
    expect(folderHref("/t/1", "")).toBe("/t/1/ssm");
  });
  it.each(["/app/db/host", "plain", "/a.b-c_d/1"])("accepts %s", (n) => expect(validateParameterName(n)).toBeNull());
  it.each([
    ["", /Enter/],
    ["/has space", /Letters/],
    ["/a//b", /like/],
    ["/a/", /like/],
    ["/" + "a/".repeat(15) + "b", /15 levels/],
    ["/" + "a".repeat(1011), /1011/],
  ])("refuses %j", (n, why) => expect(validateParameterName(n)).toMatch(why));
});

describe("level", () => {
  const all = P("/app/db/host", "/app/db/pass", "/app/list", "/other/x", "top", "/app");
  it("shows the top: folders with counts, and top-level names", () => {
    const l = level(all, "");
    expect(l.folders).toEqual([
      { name: "app", path: "/app", count: 3 },
      { name: "other", path: "/other", count: 1 },
    ]);
    expect(l.items.map((i) => i.Name)).toEqual(["/app", "top"]);
  });
  it("shows what is directly under a path", () => {
    const l = level(all, "/app");
    expect(l.folders).toEqual([{ name: "db", path: "/app/db", count: 2 }]);
    expect(l.items.map((i) => i.Name)).toEqual(["/app/list"]);
  });
  it("is empty for a path with nothing under it, and ignores a trailing slash", () => {
    expect(level(all, "/nope")).toEqual({ folders: [], items: [] });
    expect(level(all, "/app/").items.map((i) => i.Name)).toEqual(["/app/list"]);
  });
  it("does not mix /app with /application", () => {
    expect(level(P("/application/x"), "/app")).toEqual({ folders: [], items: [] });
  });
});

describe("crumbs and paths", () => {
  it("builds the breadcrumb", () => {
    expect(crumbs("/a/b")).toEqual([
      { name: "a", path: "/a" },
      { name: "b", path: "/a/b" },
    ]);
    expect(crumbs("")).toEqual([]);
  });
  it("cleans a path from the URL", () => {
    expect(cleanPath("a//b/")).toBe("/a/b");
    expect(cleanPath(undefined)).toBe("");
  });
});

describe("values", () => {
  it("spreads JSON, lists and leaves text", () => {
    expect(prettyValue('{"a":1}', "String")).toEqual({ text: '{\n  "a": 1\n}', kind: "json" });
    expect(prettyValue("a,b,c", "StringList")).toEqual({ text: "a\nb\nc", kind: "list" });
    expect(prettyValue("hello", "String")).toEqual({ text: "hello", kind: "text" });
    expect(prettyValue("12", "String")).toEqual({ text: "12", kind: "text" });
  });
  it("masks to a fixed range", () => {
    expect(mask("x")).toHaveLength(8);
    expect(mask("x".repeat(100))).toHaveLength(24);
  });
  it("adds a version or label selector", () => {
    expect(withSelector("/a", 3)).toBe("/a:3");
    expect(withSelector("/a", "prod")).toBe("/a:prod");
    expect(withSelector("/a", undefined)).toBe("/a");
    expect(withSelector("/a", "")).toBe("/a");
  });
});
