"use client";
import { toast } from "sonner";

import { Spinner } from "@/components/common";
import { Button } from "@/components/ui/button";
import { Input, Label, Select } from "@/components/ui/input";
import { useMutateOp } from "@/lib/aws-client";

import { ROLE_POLICY_NAME, ROLE_TASK_POLICY, STATES_TRUST_POLICY } from "./logic";
import { useRoles } from "./roles";

// The role a state machine runs as: type an ARN, pick one Step Functions can use, or make one (the trust policy for
// Step Functions and a policy for what Task states call).
export function RolePicker({
  value,
  onChange,
  suggestName,
  id = "sm-role",
}: {
  value: string;
  onChange: (arn: string) => void;
  /** The role is named after this, when it is made. */
  suggestName?: string;
  id?: string;
}) {
  const createRole = useMutateOp<{ Role?: { Arn: string } }>("iam", "CreateRole");
  const putPolicy = useMutateOp("iam", "PutRolePolicy");
  const roles = useRoles();
  const usable = (roles.data ?? []).filter((r) => r.trust === true);
  const hidden = (roles.data ?? []).length - usable.length;
  const busy = createRole.isPending || putPolicy.isPending;

  async function makeRole() {
    const RoleName = `${suggestName || "StateMachine"}-role`.replace(/[^\w+=,.@-]/g, "-");
    await createRole
      .mutateAsync({ RoleName, AssumeRolePolicyDocument: STATES_TRUST_POLICY })
      // the trust lets Step Functions use the role; the policy lets its Task states call the services they call
      .then(async (r) => {
        await putPolicy.mutateAsync({ RoleName, PolicyName: ROLE_POLICY_NAME, PolicyDocument: ROLE_TASK_POLICY });
        if (r.Role?.Arn) onChange(r.Role.Arn);
        toast.success(`Created role ${RoleName}`);
      })
      .catch(() => {});
  }

  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>Role ARN</Label>
      <div className="flex gap-2">
        <Input
          id={id}
          className="font-mono text-xs"
          placeholder="arn:aws:iam::000000000000:role/…"
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button type="button" variant="outline" onClick={() => void makeRole()} disabled={busy}>
          {busy && <Spinner />} Create a role
        </Button>
      </div>
      {usable.length > 0 && (
        <Select aria-label="Pick a role Step Functions can use" value="" onChange={(e) => onChange(e.target.value)}>
          <option value="">Pick a role Step Functions can use…</option>
          {usable.map((r) => (
            <option key={r.arn} value={r.arn}>
              {r.name}
            </option>
          ))}
        </Select>
      )}
      <p className="text-xs text-muted-foreground">
        A Task state fails unless the role lets <code>states.amazonaws.com</code> assume it and allows what the task
        calls. Create a role makes one with both.
        {roles.data && usable.length === 0 && " No role does yet: use Create a role."}
        {hidden > 0 && ` ${hidden} other ${hidden === 1 ? "role cannot" : "roles cannot"} be used.`}
      </p>
    </div>
  );
}
