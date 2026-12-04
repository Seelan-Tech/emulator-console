"use client";
import { useQuery } from "@tanstack/react-query";
import { ShieldAlert } from "lucide-react";
import { toast } from "sonner";

import { Spinner } from "@/components/common";
import { useTarget } from "@/components/target-context";
import { Button } from "@/components/ui/button";
import { callOp, useMutateOp } from "@/lib/aws-client";

import { roleName } from "../logic";
import { DESIGNER_POLICY, missing, policyFor } from "./actions";

type Docs = { all: unknown[]; designerActions: string[] };

const decode = (doc: unknown): unknown => {
  if (typeof doc !== "string") return doc;
  try {
    return JSON.parse(doc.trimStart().startsWith("%") ? decodeURIComponent(doc) : doc);
  } catch {
    return undefined;
  }
};
const actionsIn = (doc: unknown): string[] => {
  const st = (doc as { Statement?: unknown } | undefined)?.Statement;
  return (Array.isArray(st) ? st : st ? [st] : []).flatMap((s: { Action?: unknown }) =>
    (Array.isArray(s?.Action) ? s.Action : s?.Action ? [s.Action] : []).map(String),
  );
};

// The policy documents of a role, inline and attached (a bounded read: a few calls, one at a time). undefined when the
// role cannot be read: the caller then says nothing rather than guess.
function useRoleDocs(roleArn: string) {
  const { tid, region } = useTarget();
  const valid = /^arn:[\w-]+:iam::\d*:role\/.+/.test(roleArn);
  return useQuery({
    queryKey: [tid, "iam", "sfn-role-docs", roleArn, region],
    enabled: valid,
    retry: false,
    queryFn: async (): Promise<Docs | undefined> => {
      const RoleName = roleName(roleArn);
      try {
        const out: Docs = { all: [], designerActions: [] };
        const inline = await callOp<{ PolicyNames?: string[] }>(tid, "iam", "ListRolePolicies", { RoleName }, region);
        for (const PolicyName of inline.PolicyNames ?? []) {
          const r = await callOp<{ PolicyDocument?: unknown }>(
            tid,
            "iam",
            "GetRolePolicy",
            { RoleName, PolicyName },
            region,
          );
          const doc = decode(r.PolicyDocument);
          out.all.push(doc);
          if (PolicyName === DESIGNER_POLICY) out.designerActions = actionsIn(doc);
        }
        const attached = await callOp<{ AttachedPolicies?: { PolicyArn: string }[] }>(
          tid,
          "iam",
          "ListAttachedRolePolicies",
          { RoleName },
          region,
        );
        for (const { PolicyArn } of attached.AttachedPolicies ?? []) {
          const p = await callOp<{ Policy?: { DefaultVersionId?: string } }>(
            tid,
            "iam",
            "GetPolicy",
            { PolicyArn },
            region,
          );
          const v = await callOp<{ PolicyVersion?: { Document?: unknown } }>(
            tid,
            "iam",
            "GetPolicyVersion",
            { PolicyArn, VersionId: p.Policy?.DefaultVersionId ?? "v1" },
            region,
          );
          out.all.push(decode(v.PolicyVersion?.Document));
        }
        return out;
      } catch {
        return undefined;
      }
    },
  });
}

// Whether the role the machine runs as allows what its actions call, with a button that adds what is missing. A Task
// whose role may not call the service fails when it runs ("no identity-based policy allows"), which is slow to find.
export function RoleCheck({ definition, roleArn }: { definition: string; roleArn: string }) {
  const docs = useRoleDocs(roleArn.trim());
  const put = useMutateOp("iam", "PutRolePolicy");
  if (!docs.data) return null;
  const lacking = missing(docs.data.all, definition);
  if (lacking.length === 0) return null;
  const actions = [...new Set(lacking.map((n) => n.action))];
  const name = roleName(roleArn.trim());

  const fix = () =>
    put
      .mutateAsync({
        RoleName: name,
        PolicyName: DESIGNER_POLICY,
        PolicyDocument: policyFor([...actions, ...docs.data!.designerActions]),
      })
      .then(() => toast.success(`Added ${actions.join(", ")} to ${name}`))
      .catch(() => {});

  return (
    <div
      role="status"
      className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3 text-sm"
    >
      <ShieldAlert className="size-4 shrink-0 text-warning-text" aria-hidden />
      <p className="min-w-0 flex-1">
        The role <code className="font-mono text-xs">{name}</code> does not allow{" "}
        {actions.map((a, i) => (
          <span key={a}>
            {i > 0 && ", "}
            <code className="font-mono text-xs">{a}</code>
          </span>
        ))}
        , so {lacking.length === 1 ? `“${lacking[0]!.state}”` : "these states"} will fail when it runs.
      </p>
      <Button type="button" size="sm" variant="outline" disabled={put.isPending} onClick={() => void fix()}>
        {put.isPending && <Spinner />} Add permissions
      </Button>
    </div>
  );
}
