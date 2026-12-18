import { describe, expect, it } from "vitest";

import { deletePolicy, emptyAndDelete, type Run } from "./cascade";

// A fake IAM that answers the reads and remembers the writes, in order.
function fake(answers: Record<string, unknown>, failing: string[] = []) {
  const calls: string[] = [];
  const run: Run = async (op, input) => {
    calls.push(`${op} ${JSON.stringify(input)}`);
    if (failing.includes(op)) throw new Error(`${op} failed`);
    return (answers[op] ?? {}) as never;
  };
  return { run, calls };
}

describe("emptyAndDelete", () => {
  it("detaches and removes the inline policies of a role, then deletes it", async () => {
    const { run, calls } = fake({
      ListAttachedRolePolicies: { AttachedPolicies: [{ PolicyArn: "arn:p1" }] },
      ListRolePolicies: { PolicyNames: ["inl"] },
    });
    await emptyAndDelete(run, "role", "r");
    expect(calls.map((c) => c.split(" ")[0])).toEqual([
      "ListAttachedRolePolicies",
      "DetachRolePolicy",
      "ListRolePolicies",
      "DeleteRolePolicy",
      "DeleteRole",
    ]);
    expect(calls[1]).toBe('DetachRolePolicy {"RoleName":"r","PolicyArn":"arn:p1"}');
  });

  it("removes a user's keys, login profile and groups first, and carries on without a login profile", async () => {
    const { run, calls } = fake(
      {
        ListAccessKeys: { AccessKeyMetadata: [{ AccessKeyId: "K1" }] },
        ListGroupsForUser: { Groups: [{ GroupName: "g" }] },
      },
      ["DeleteLoginProfile"],
    );
    await emptyAndDelete(run, "user", "u");
    const ops = calls.map((c) => c.split(" ")[0]);
    expect(ops.slice(0, 5)).toEqual([
      "ListAccessKeys",
      "DeleteAccessKey",
      "DeleteLoginProfile",
      "ListGroupsForUser",
      "RemoveUserFromGroup",
    ]);
    expect(ops.at(-1)).toBe("DeleteUser");
  });

  it("removes the members of a group before deleting it", async () => {
    const { run, calls } = fake({ GetGroup: { Users: [{ UserName: "u1" }, { UserName: "u2" }] } });
    await emptyAndDelete(run, "group", "g");
    expect(calls.filter((c) => c.startsWith("RemoveUserFromGroup"))).toHaveLength(2);
    expect(calls.at(-1)).toBe('DeleteGroup {"GroupName":"g"}');
  });

  it("stops at the first failure and does not delete", async () => {
    const { run, calls } = fake({ ListAttachedRolePolicies: { AttachedPolicies: [{ PolicyArn: "a" }] } }, [
      "DetachRolePolicy",
    ]);
    await expect(emptyAndDelete(run, "role", "r")).rejects.toThrow("DetachRolePolicy failed");
    expect(calls.some((c) => c.startsWith("DeleteRole "))).toBe(false);
  });
});

describe("deletePolicy", () => {
  it("deletes the other versions, then the policy", async () => {
    const { run, calls } = fake({
      ListPolicyVersions: {
        Versions: [
          { VersionId: "v2", IsDefaultVersion: true },
          { VersionId: "v1", IsDefaultVersion: false },
        ],
      },
    });
    await deletePolicy(run, "arn:p");
    expect(calls).toEqual([
      'ListPolicyVersions {"PolicyArn":"arn:p"}',
      'DeletePolicyVersion {"PolicyArn":"arn:p","VersionId":"v1"}',
      'DeletePolicy {"PolicyArn":"arn:p"}',
    ]);
  });
});
