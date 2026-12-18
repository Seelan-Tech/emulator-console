import { type Principal, PRINCIPALS } from "./logic";

// IAM refuses to delete a role, user or group that still has policies, keys or members: it must be emptied first.
// `run` is one call at a time (the emulator drops parallel bursts); the order here is the order IAM needs.
export type Run = <Out = unknown>(op: string, input: Record<string, unknown>) => Promise<Out>;

export async function emptyAndDelete(run: Run, kind: Principal, name: string): Promise<void> {
  const ops = PRINCIPALS[kind];
  const who = { [ops.name]: name };

  if (kind === "user") {
    const keys = await run<{ AccessKeyMetadata?: { AccessKeyId: string }[] }>("ListAccessKeys", who);
    for (const k of keys.AccessKeyMetadata ?? []) await run("DeleteAccessKey", { ...who, AccessKeyId: k.AccessKeyId });
    // A user has a login profile only when one was made (outside this console): not having one is not an error.
    await run("DeleteLoginProfile", who).catch(() => undefined);
    const groups = await run<{ Groups?: { GroupName: string }[] }>("ListGroupsForUser", who);
    for (const g of groups.Groups ?? []) await run("RemoveUserFromGroup", { ...who, GroupName: g.GroupName });
  }
  if (kind === "group") {
    const group = await run<{ Users?: { UserName: string }[] }>("GetGroup", who);
    for (const u of group.Users ?? []) await run("RemoveUserFromGroup", { ...who, UserName: u.UserName });
  }

  const attached = await run<{ AttachedPolicies?: { PolicyArn: string }[] }>(ops.attached, who);
  for (const p of attached.AttachedPolicies ?? []) await run(ops.detach, { ...who, PolicyArn: p.PolicyArn });
  const inline = await run<{ PolicyNames?: string[] }>(ops.inline, who);
  for (const n of inline.PolicyNames ?? []) await run(ops.deleteInline, { ...who, PolicyName: n });
  await run(ops.remove, who);
}

// A policy goes only when nothing uses it; its other versions go first (the default one goes with the policy).
export async function deletePolicy(run: Run, arn: string): Promise<void> {
  const versions = await run<{ Versions?: { VersionId: string; IsDefaultVersion?: boolean }[] }>("ListPolicyVersions", {
    PolicyArn: arn,
  });
  for (const v of versions.Versions ?? [])
    if (!v.IsDefaultVersion) await run("DeletePolicyVersion", { PolicyArn: arn, VersionId: v.VersionId });
  await run("DeletePolicy", { PolicyArn: arn });
}
