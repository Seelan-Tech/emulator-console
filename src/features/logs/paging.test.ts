import { describe, expect, it } from "vitest";

import { fetchPages } from "./paging";

type Page = { xs: number[]; next?: string };
const read = (p: Page) => ({ items: p.xs, next: p.next });

describe("fetchPages", () => {
  it("follows tokens until there are none", async () => {
    const pages: Record<string, Page> = { start: { xs: [1, 2], next: "a" }, a: { xs: [3] } };
    const r = await fetchPages((t) => Promise.resolve(pages[t ?? "start"]!), read, 5);
    expect(r).toEqual({ items: [1, 2, 3], truncated: false });
  });
  it("stops at an empty page that still has a token", async () => {
    const pages: Record<string, Page> = { start: { xs: [1], next: "a" }, a: { xs: [], next: "b" } };
    const r = await fetchPages((t) => Promise.resolve(pages[t ?? "start"]!), read, 5);
    expect(r).toEqual({ items: [1], truncated: false });
  });
  it("says so when the page limit cuts the list", async () => {
    const r = await fetchPages(() => Promise.resolve({ xs: [1], next: "more" }), read, 3);
    expect(r).toEqual({ items: [1, 1, 1], truncated: true });
  });
});
