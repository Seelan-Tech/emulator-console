import { describe, expect, it } from "vitest";

import {
  decisionLabel,
  decisionVariant,
  decodeDocument,
  iamHref,
  isAwsManaged,
  isKind,
  listHref,
  policyNameOf,
  prettyDocument,
  splitList,
  statements,
  tabOf,
  trustPolicyFor,
  validateDocument,
  validateName,
} from "./logic";

const encoded = encodeURIComponent(
  JSON.stringify({
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
  }),
);

describe("links", () => {
  it("puts the kind and the name in the query", () => {
    expect(iamHref("/t/1", "role", "my-role")).toBe("/t/1/iam/detail?kind=role&name=my-role");
    expect(iamHref("/t/1", "policy", "arn:aws:iam::0:policy/a/b")).toBe(
      "/t/1/iam/detail?kind=policy&name=arn%3Aaws%3Aiam%3A%3A0%3Apolicy%2Fa%2Fb",
    );
  });
  it("links to a tab of the list", () => {
    expect(listHref("/t/1")).toBe("/t/1/iam");
    expect(listHref("/t/1", "users")).toBe("/t/1/iam?tab=users");
  });
  it("falls back to roles for an unknown tab or kind", () => {
    expect(tabOf("groups")).toBe("groups");
    expect(tabOf("nope")).toBe("roles");
    expect(tabOf(undefined)).toBe("roles");
    expect(isKind("policy")).toBe(true);
    expect(isKind("x")).toBe(false);
  });
});

describe("validateName", () => {
  it("accepts IAM names", () => {
    expect(validateName("role", "my-role_1+=,.@")).toBeNull();
  });
  it("rejects empty, long and odd names", () => {
    expect(validateName("role", "")).toMatch(/Enter/);
    expect(validateName("role", "a b")).toMatch(/Letters/);
    expect(validateName("role", "a".repeat(65))).toMatch(/64/);
    expect(validateName("group", "a".repeat(65))).toBeNull();
    expect(validateName("policy", "a".repeat(129))).toMatch(/128/);
  });
});

describe("policy names", () => {
  it("reads the name and the owner of a policy ARN", () => {
    expect(policyNameOf("arn:aws:iam::000000000000:policy/team/my-pol")).toBe("my-pol");
    expect(isAwsManaged("arn:aws:iam::aws:policy/AdministratorAccess")).toBe(true);
    expect(isAwsManaged("arn:aws:iam::000000000000:policy/mine")).toBe(false);
  });
});

describe("documents", () => {
  it("decodes a URL-encoded or plain document", () => {
    expect((decodeDocument(encoded) as { Version: string }).Version).toBe("2012-10-17");
    expect(decodeDocument('{"a":1}')).toEqual({ a: 1 });
    expect(decodeDocument(undefined)).toBeUndefined();
    expect(decodeDocument("%zz")).toBeUndefined();
  });
  it("pretty-prints, and leaves what it cannot read", () => {
    expect(prettyDocument('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyDocument("not json")).toBe("not json");
    expect(prettyDocument(undefined)).toBe("");
  });
  it("validates a policy", () => {
    expect(validateDocument("")).toMatch(/Enter/);
    expect(validateDocument("{")).toMatch(/not valid JSON/);
    expect(validateDocument("[]")).toMatch(/object/);
    expect(validateDocument("{}")).toMatch(/at least one/);
    expect(validateDocument('{"Statement":[{"Effect":"Maybe","Action":"*"}]}')).toMatch(/Allow or Deny/);
    expect(validateDocument('{"Statement":[{"Effect":"Allow"}]}')).toMatch(/Action/);
    expect(validateDocument('{"Statement":{"Effect":"Allow","Action":"*"}}')).toBeNull();
  });
  it("needs a principal in a trust policy", () => {
    expect(validateDocument('{"Statement":[{"Effect":"Allow","Action":"sts:AssumeRole"}]}', true)).toMatch(/Principal/);
    expect(validateDocument(trustPolicyFor("lambda.amazonaws.com"), true)).toBeNull();
  });
  it("lists the statements in plain words", () => {
    expect(statements(encoded)).toEqual([
      { effect: "Allow", actions: ["sts:AssumeRole"], resources: [], principals: ["Service: lambda.amazonaws.com"] },
    ]);
    const rows = statements(
      '{"Statement":[{"Effect":"Deny","NotAction":"s3:*","Resource":["a","b"],"Principal":"*"}]}',
    );
    expect(rows[0]).toEqual({ effect: "Deny", actions: ["not s3:*"], resources: ["a", "b"], principals: ["*"] });
    expect(statements(undefined)).toEqual([]);
  });
});

describe("simulation", () => {
  it("names the decisions", () => {
    expect(decisionLabel("allowed")).toBe("Allowed");
    expect(decisionLabel("implicitDeny")).toBe("Not allowed");
    expect(decisionLabel("explicitDeny")).toBe("Denied by a statement");
    expect(decisionLabel(undefined)).toBe("Unknown");
    expect(decisionVariant("allowed")).toBe("success");
    expect(decisionVariant("explicitDeny")).toBe("destructive");
    expect(decisionVariant("implicitDeny")).toBe("warning");
  });
  it("splits a list of actions", () => {
    expect(splitList("s3:GetObject, s3:PutObject\nsqs:*")).toEqual(["s3:GetObject", "s3:PutObject", "sqs:*"]);
    expect(splitList("")).toEqual([]);
  });
});
