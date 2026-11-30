import { useQuery } from "@tanstack/react-query";

import { useTarget } from "@/components/target-context";
import { callOp } from "@/lib/aws-client";

import { roleName, trustsStates } from "./logic";

export type RoleRow = { name: string; arn: string; trust: boolean | undefined };

// Every IAM role with whether Step Functions can assume it (a bounded loop: a runaway marker must not hang the page).
export function useRoles() {
  const { tid, region } = useTarget();
  return useQuery({
    queryKey: [tid, "iam", "sfn-roles", region],
    queryFn: async (): Promise<RoleRow[]> => {
      const out: RoleRow[] = [];
      let marker: string | undefined;
      for (let page = 0; page < 20; page++) {
        const r = await callOp<{
          Roles?: { RoleName: string; Arn: string; AssumeRolePolicyDocument?: string }[];
          IsTruncated?: boolean;
          Marker?: string;
        }>(tid, "iam", "ListRoles", marker ? { Marker: marker } : {}, region);
        for (const role of r.Roles ?? [])
          out.push({ name: role.RoleName, arn: role.Arn, trust: trustsStates(role.AssumeRolePolicyDocument) });
        marker = r.IsTruncated ? r.Marker : undefined;
        if (!marker) break;
      }
      return out.sort((a, b) => a.name.localeCompare(b.name));
    },
  });
}

// Whether the role a machine runs as can be assumed by Step Functions. undefined: the role could not be read.
export function useRoleTrust(roleArn: string | undefined) {
  const { tid, region } = useTarget();
  return useQuery({
    queryKey: [tid, "iam", "sfn-role-trust", roleArn, region],
    enabled: !!roleArn,
    queryFn: async (): Promise<boolean | undefined> => {
      try {
        const { Role } = await callOp<{ Role?: { AssumeRolePolicyDocument?: string } }>(
          tid,
          "iam",
          "GetRole",
          { RoleName: roleName(roleArn!) },
          region,
        );
        return trustsStates(Role?.AssumeRolePolicyDocument);
      } catch {
        return undefined;
      }
    },
  });
}
