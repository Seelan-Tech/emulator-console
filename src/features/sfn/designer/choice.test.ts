import { describe, expect, test } from "vitest";

import { OPERATORS, parseValue, showValue, simpleRule, withOperator } from "./choice";

describe("choice rules", () => {
  test("a rule of one comparison is simple; And, Or, Not, a path comparison or an unknown operator is not", () => {
    expect(simpleRule({ Variable: "$.n", NumericGreaterThan: 1, Next: "A" })).toEqual({
      variable: "$.n",
      op: "NumericGreaterThan",
      value: 1,
    });
    expect(simpleRule({ Variable: "$.a", StringEquals: "x", Comment: "c", Next: "A" })).toBeDefined();
    expect(simpleRule({ And: [], Next: "A" })).toBeUndefined();
    expect(simpleRule({ Variable: "$.a", StringEqualsPath: "$.b", Next: "A" })).toBeUndefined();
    expect(simpleRule({ Variable: "$.a", StringEquals: "x", NumericEquals: 1 })).toBeUndefined();
    expect(simpleRule({ Variable: "$.a", Next: "A" })).toBeUndefined();
    expect(simpleRule({ StringEquals: "x" })).toBeUndefined();
  });

  test("changing the operator keeps the value when its type fits, and starts a fitting one when not", () => {
    const rule = { Variable: "$.n", NumericEquals: 5, Next: "A", Comment: "c" };
    expect(withOperator(rule, "NumericLessThan")).toEqual({
      Variable: "$.n",
      NumericLessThan: 5,
      Next: "A",
      Comment: "c",
    });
    expect(withOperator(rule, "StringEquals")).toEqual({ Variable: "$.n", StringEquals: "", Next: "A", Comment: "c" });
    expect(withOperator(rule, "BooleanEquals")).toMatchObject({ BooleanEquals: true });
    expect(withOperator(rule, "TimestampEquals")).toMatchObject({ TimestampEquals: "2030-01-01T00:00:00Z" });
    // the key order of the rule stays
    expect(Object.keys(withOperator(rule, "NumericLessThan"))).toEqual([
      "Variable",
      "NumericLessThan",
      "Next",
      "Comment",
    ]);
    expect(Object.keys(withOperator({ Variable: "$.x", Next: "A" }, "IsNull"))).toEqual(["Variable", "Next", "IsNull"]);
  });

  test("a typed value is read by the type of the operator", () => {
    expect(parseValue("NumericEquals", " 2.5 ")).toEqual({ value: 2.5 });
    expect(parseValue("NumericEquals", "abc")).toHaveProperty("error");
    expect(parseValue("NumericEquals", "")).toHaveProperty("error");
    expect(parseValue("BooleanEquals", "true")).toEqual({ value: true });
    expect(parseValue("IsPresent", "maybe")).toHaveProperty("error");
    expect(parseValue("TimestampEquals", "2030-01-01T00:00:00Z")).toEqual({ value: "2030-01-01T00:00:00Z" });
    expect(parseValue("TimestampEquals", "tomorrow")).toHaveProperty("error");
    expect(parseValue("StringEquals", " a b ")).toEqual({ value: " a b " });
  });

  test("every operator is named once, and values are shown as text", () => {
    expect(new Set(OPERATORS.map((o) => o.op)).size).toBe(OPERATORS.length);
    expect(showValue("a")).toBe("a");
    expect(showValue(3)).toBe("3");
    expect(showValue(false)).toBe("false");
    expect(showValue({})).toBe("");
  });
});
