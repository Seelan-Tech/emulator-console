"use client";
import { EmptyState } from "@/components/common";

import { isKind } from "./logic";
import { PolicyView } from "./policy-view";
import { PrincipalView } from "./principal-view";

// One page for every kind: `?kind=role|user|group|policy&name=…` (a policy is named by its ARN).
export function IamDetail({ kind, name }: { kind: string | undefined; name: string }) {
  if (!isKind(kind)) return <EmptyState title="Unknown kind of IAM entity" />;
  return kind === "policy" ? <PolicyView arn={name} /> : <PrincipalView kind={kind} name={name} />;
}
