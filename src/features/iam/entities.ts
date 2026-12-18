import { useQuery } from "@tanstack/react-query";

import { useTarget } from "@/components/target-context";
import { callOp } from "@/lib/aws-client";
import { fetchPages } from "@/lib/paging";

import type { Kind } from "./logic";

// One row of a list, whatever the kind: what the table shows.
export type Entity = {
  name: string;
  arn: string;
  created?: string;
  note?: string; // a role's description, or how many things a policy is attached to
  updated?: string;
};
export type PolicyScope = "Local" | "AWS";

type Page = {
  Roles?: { RoleName: string; Arn: string; Description?: string; CreateDate?: string }[];
  Users?: { UserName: string; Arn: string; CreateDate?: string }[];
  Groups?: { GroupName: string; Arn: string; CreateDate?: string }[];
  Policies?: { PolicyName: string; Arn: string; AttachmentCount?: number; CreateDate?: string; UpdateDate?: string }[];
  IsTruncated?: boolean;
  Marker?: string;
};

const MAX_PAGES = 20;

const OPS: Record<Kind, string> = { role: "ListRoles", user: "ListUsers", group: "ListGroups", policy: "ListPolicies" };

function rows(kind: Kind, p: Page): Entity[] {
  switch (kind) {
    case "role":
      return (p.Roles ?? []).map((r) => ({ name: r.RoleName, arn: r.Arn, created: r.CreateDate, note: r.Description }));
    case "user":
      return (p.Users ?? []).map((u) => ({ name: u.UserName, arn: u.Arn, created: u.CreateDate }));
    case "group":
      return (p.Groups ?? []).map((g) => ({ name: g.GroupName, arn: g.Arn, created: g.CreateDate }));
    case "policy":
      return (p.Policies ?? []).map((x) => ({
        name: x.PolicyName,
        arn: x.Arn,
        created: x.CreateDate,
        updated: x.UpdateDate,
        note: `${x.AttachmentCount ?? 0}`,
      }));
  }
}

// Every role, user, group or policy of the target (marker-paged), cached under [tid, "iam"] so a write refreshes it.
export function useEntities(kind: Kind, scope: PolicyScope = "Local", enabled = true) {
  const { tid, region } = useTarget();
  return useQuery({
    queryKey: [tid, "iam", "all", kind, kind === "policy" ? scope : "", region],
    enabled,
    queryFn: async () => {
      const got = await fetchPages(
        (Marker) =>
          callOp<Page>(
            tid,
            "iam",
            OPS[kind],
            { ...(kind === "policy" ? { Scope: scope } : {}), ...(Marker ? { Marker } : {}) },
            region,
          ),
        (p) => ({ items: rows(kind, p), next: p.IsTruncated ? p.Marker : undefined }),
        MAX_PAGES,
      );
      return { ...got, items: got.items.sort((a, b) => a.name.localeCompare(b.name)) };
    },
  });
}
