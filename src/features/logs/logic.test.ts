import { describe, expect, it } from "vitest";

import {
  eventLevel,
  eventsFromText,
  filterRequest,
  lambdaFunctionOfGroup,
  logGroupHref,
  RETENTION_DAYS,
  retentionLabel,
  validateGroupName,
  validateStreamName,
} from "./logic";

describe("names", () => {
  it("encodes the group in the link, slashes included", () => {
    expect(logGroupHref("/t/1", "/aws/lambda/fn")).toBe("/t/1/logs/detail?name=%2Faws%2Flambda%2Ffn");
  });
  it("finds the function of a Lambda group", () => {
    expect(lambdaFunctionOfGroup("/aws/lambda/my-fn")).toBe("my-fn");
    expect(lambdaFunctionOfGroup("/aws/lambda/a/b")).toBeUndefined();
    expect(lambdaFunctionOfGroup("/app/x")).toBeUndefined();
  });
  it("validates group names", () => {
    expect(validateGroupName("")).toBe("Enter a name");
    expect(validateGroupName("/app/web.v1_#2-x")).toBeNull();
    expect(validateGroupName("bad name")).toMatch(/Letters/);
    expect(validateGroupName("a".repeat(513))).toMatch(/512/);
  });
  it("validates stream names", () => {
    expect(validateStreamName("2026/12/15/[$LATEST]abc")).toBeNull();
    expect(validateStreamName("a:b")).toMatch(/Colons/);
    expect(validateStreamName("")).toBe("Enter a name");
  });
});

describe("retention", () => {
  it("labels values", () => {
    expect(retentionLabel(undefined)).toBe("Never expire");
    expect(retentionLabel(1)).toBe("1 day");
    expect(retentionLabel(7)).toBe("7 days");
    expect(retentionLabel(365)).toBe("1 year");
    expect(retentionLabel(1827)).toBe("1827 days");
    expect(retentionLabel(3650)).toBe("10 years");
  });
  it("lists the values the service accepts", () => {
    expect(RETENTION_DAYS).toContain(14);
    expect(RETENTION_DAYS).not.toContain(8);
  });
});

describe("eventLevel", () => {
  it.each([
    ['{"level":"ERROR","a":1}', "error"],
    ['{"severity":"warning"}', "warn"],
    ["[ERROR] ValueError: boom", "error"],
    ["2026-01-01T00:00:00Z\tabc\tERROR\tInvoke Error", "error"],
    ["level=warn msg=slow", "warn"],
    ["INFO started", "info"],
    ["DEBUG x", "debug"],
    ["hello world", undefined],
    ["terrorist information", undefined],
    ["{broken json ERROR", "error"],
  ])("%s", (msg, level) => expect(eventLevel(msg)).toBe(level));
});

describe("requests", () => {
  it("leaves out an empty pattern, stream and token", () => {
    expect(filterRequest({ group: "g", now: 1000, windowMs: 400, pattern: "  " })).toEqual({
      logGroupName: "g",
      startTime: 600,
      limit: 500,
    });
  });
  it("adds the pattern, stream and token", () => {
    expect(
      filterRequest({
        group: "g",
        now: 1000,
        windowMs: 400,
        pattern: " ERROR ",
        stream: "s",
        nextToken: "t",
        limit: 5,
      }),
    ).toEqual({
      logGroupName: "g",
      startTime: 600,
      limit: 5,
      filterPattern: "ERROR",
      logStreamNames: ["s"],
      nextToken: "t",
    });
  });
  it("makes one event per non-empty line", () => {
    expect(eventsFromText("a\r\n\n  \nb", 9)).toEqual([
      { timestamp: 9, message: "a" },
      { timestamp: 9, message: "b" },
    ]);
  });
});
