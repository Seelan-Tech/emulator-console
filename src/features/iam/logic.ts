import { tryParseJson } from "@/lib/json";

// Pure helpers for the IAM screens: links, names, policy documents and what each kind of principal is called in the API.
export const TABS = ["roles", "users", "groups", "policies"] as const;
export type Tab = (typeof TABS)[number];
export const tabOf = (v: string | null | undefined): Tab =>
  (TABS as readonly string[]).includes(v ?? "") ? (v as Tab) : "roles";

export type Kind = "role" | "user" | "group" | "policy";
export type Principal = Exclude<Kind, "policy">;
export const isKind = (v: string | undefined): v is Kind =>
  v === "role" || v === "user" || v === "group" || v === "policy";

// A name can hold only a few symbols, but a policy is found by its ARN (which has slashes): both travel as query parameters.
export const iamHref = (base: string, kind: Kind, name: string) =>
  `${base}/iam/detail?kind=${kind}&name=${encodeURIComponent(name)}`;
export const listHref = (base: string, tab?: Tab) => (tab ? `${base}/iam?tab=${tab}` : `${base}/iam`);

// The operations and input names for the three kinds of principal that share the permissions screens.
export const PRINCIPALS: Record<
  Principal,
  {
    label: string;
    name: string;
    tab: Tab;
    list: string;
    attach: string;
    detach: string;
    attached: string;
    inline: string;
    getInline: string;
    putInline: string;
    deleteInline: string;
    remove: string;
  }
> = {
  role: {
    label: "role",
    name: "RoleName",
    tab: "roles",
    list: "ListRoles",
    attach: "AttachRolePolicy",
    detach: "DetachRolePolicy",
    attached: "ListAttachedRolePolicies",
    inline: "ListRolePolicies",
    getInline: "GetRolePolicy",
    putInline: "PutRolePolicy",
    deleteInline: "DeleteRolePolicy",
    remove: "DeleteRole",
  },
  user: {
    label: "user",
    name: "UserName",
    tab: "users",
    list: "ListUsers",
    attach: "AttachUserPolicy",
    detach: "DetachUserPolicy",
    attached: "ListAttachedUserPolicies",
    inline: "ListUserPolicies",
    getInline: "GetUserPolicy",
    putInline: "PutUserPolicy",
    deleteInline: "DeleteUserPolicy",
    remove: "DeleteUser",
  },
  group: {
    label: "group",
    name: "GroupName",
    tab: "groups",
    list: "ListGroups",
    attach: "AttachGroupPolicy",
    detach: "DetachGroupPolicy",
    attached: "ListAttachedGroupPolicies",
    inline: "ListGroupPolicies",
    getInline: "GetGroupPolicy",
    putInline: "PutGroupPolicy",
    deleteInline: "DeleteGroupPolicy",
    remove: "DeleteGroup",
  },
};

// IAM names: letters, digits and + = , . @ _ -. Roles and users take 64 characters, groups and policies 128.
export function validateName(kind: Kind, name: string): string | null {
  if (!name) return "Enter a name";
  const max = kind === "role" || kind === "user" ? 64 : 128;
  if (name.length > max) return `Use at most ${max} characters`;
  if (!/^[A-Za-z0-9+=,.@_-]+$/.test(name)) return "Letters, digits and + = , . @ _ - only";
  return null;
}

export const policyNameOf = (arn: string) => arn.split("/").pop() ?? arn;
export const isAwsManaged = (arn: string) => arn.includes(":aws:policy/");

// Policy documents come back URL-encoded from IAM (a string that starts with %7B); some paths give plain JSON.
export function decodeDocument(raw: string | undefined): unknown {
  if (!raw) return undefined;
  try {
    return JSON.parse(raw.trimStart().startsWith("%") ? decodeURIComponent(raw) : raw);
  } catch {
    return undefined;
  }
}

export function prettyDocument(raw: string | undefined): string {
  const doc = decodeDocument(raw);
  return doc === undefined ? (raw ?? "") : JSON.stringify(doc, null, 2);
}

// Is the text a policy IAM would accept at first sight? A trust policy also needs a Principal in every statement.
export function validateDocument(text: string, trust = false): string | null {
  if (!text.trim()) return "Enter a policy document";
  const doc = tryParseJson(text) as { Statement?: unknown } | null | undefined;
  if (doc === undefined) return "The document is not valid JSON";
  if (!doc || typeof doc !== "object" || Array.isArray(doc)) return "The document must be a JSON object";
  const list = Array.isArray(doc.Statement) ? doc.Statement : doc.Statement ? [doc.Statement] : [];
  if (list.length === 0) return "Add at least one statement";
  for (const [i, s] of list.entries()) {
    const st = s as {
      Effect?: string;
      Action?: unknown;
      NotAction?: unknown;
      Principal?: unknown;
      NotPrincipal?: unknown;
    } | null;
    const at = `Statement ${i + 1}`;
    if (st?.Effect !== "Allow" && st?.Effect !== "Deny") return `${at}: Effect must be Allow or Deny`;
    if (st.Action === undefined && st.NotAction === undefined) return `${at}: add an Action`;
    if (trust && st.Principal === undefined && st.NotPrincipal === undefined)
      return `${at}: a trust policy needs a Principal`;
  }
  return null;
}

export type StatementRow = { effect: string; actions: string[]; resources: string[]; principals: string[] };
const many = (v: unknown): string[] => (Array.isArray(v) ? v : v === undefined ? [] : [v]).map(String);

// A readable view of a document's statements (what is allowed or denied, on what, and for whom).
export function statements(raw: string | undefined): StatementRow[] {
  const doc = decodeDocument(raw) as { Statement?: unknown } | undefined;
  const list = Array.isArray(doc?.Statement) ? doc.Statement : doc?.Statement ? [doc.Statement] : [];
  return list.map(
    (s: { Effect?: string; Action?: unknown; NotAction?: unknown; Resource?: unknown; Principal?: unknown }) => {
      const p = s.Principal;
      const principals =
        p === "*"
          ? ["*"]
          : p && typeof p === "object"
            ? Object.entries(p).flatMap(([k, v]) => many(v).map((x) => `${k}: ${x}`))
            : [];
      return {
        effect: String(s.Effect ?? ""),
        actions: s.NotAction !== undefined ? many(s.NotAction).map((a) => `not ${a}`) : many(s.Action),
        resources: many(s.Resource),
        principals,
      };
    },
  );
}

// Services that commonly assume a role, for the trust policy of a new one.
export const TRUST_SERVICES = [
  "lambda.amazonaws.com",
  "states.amazonaws.com",
  "events.amazonaws.com",
  "scheduler.amazonaws.com",
  "apigateway.amazonaws.com",
  "ecs-tasks.amazonaws.com",
  "ec2.amazonaws.com",
  "sns.amazonaws.com",
] as const;

export const trustPolicyFor = (service: string): string =>
  JSON.stringify(
    {
      Version: "2012-10-17",
      Statement: [{ Effect: "Allow", Principal: { Service: service }, Action: "sts:AssumeRole" }],
    },
    null,
    2,
  );

export const EXAMPLE_POLICY = JSON.stringify(
  { Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: ["s3:GetObject"], Resource: "*" }] },
  null,
  2,
);

// A simulation answers allowed, explicitDeny or implicitDeny.
export const decisionLabel = (d: string | undefined) =>
  d === "allowed"
    ? "Allowed"
    : d === "explicitDeny"
      ? "Denied by a statement"
      : d === "implicitDeny"
        ? "Not allowed"
        : (d ?? "Unknown");
export const decisionVariant = (d: string | undefined) =>
  d === "allowed" ? "success" : d === "explicitDeny" ? "destructive" : "warning";

// "s3:GetObject, s3:PutObject" or one per line.
export const splitList = (text: string): string[] => text.split(/[\s,]+/).filter(Boolean);
