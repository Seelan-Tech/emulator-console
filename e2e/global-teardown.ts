import { request } from "@playwright/test";

// Every spec removes what it creates. This is the safety net: it looks for anything left behind by a test
// (names start with e2e-, pal-, secret-), removes it so the next run starts clean, and then FAILS the run so the
// leak gets fixed rather than hidden.
const PREFIX = /^(e2e-|pal-|secret-)/;

export default async function globalTeardown(config: { projects: { use: { baseURL?: string } }[] }) {
  const baseURL = config.projects[0]?.use.baseURL ?? "http://localhost:3000";
  const ctx = await request.newContext({ baseURL });
  const leaks: string[] = [];
  try {
    await ctx.get("/"); // loading the Targets page creates the Local emulator target
    const targets = (await (await ctx.get("/api/targets")).json()) as { id: string; name: string }[];
    const tid = targets.find((t) => t.name === "Local emulator")?.id;
    if (!tid) return;

    const call = async <T>(svc: string, op: string, input: unknown = {}): Promise<T | null> => {
      const r = (await (await ctx.post(`/api/targets/${tid}/${svc}/${op}`, { data: input })).json()) as {
        ok: boolean;
        output?: T;
      };
      return r.ok ? (r.output ?? null) : null;
    };
    const mine = (names: (string | undefined)[] | undefined) =>
      (names ?? []).filter((n): n is string => !!n && PREFIX.test(n));

    for (const b of mine(
      (await call<{ Buckets?: { Name?: string }[] }>("s3", "ListBuckets"))?.Buckets?.map((x) => x.Name),
    )) {
      leaks.push(`s3 bucket ${b}`);
      const objs = await call<{ Contents?: { Key?: string }[] }>("s3", "ListObjectsV2", { Bucket: b });
      for (const o of objs?.Contents ?? []) await call("s3", "DeleteObject", { Bucket: b, Key: o.Key });
      await call("s3", "DeleteBucket", { Bucket: b });
    }
    for (const t of mine((await call<{ TableNames?: string[] }>("dynamodb", "ListTables"))?.TableNames)) {
      // a table that is already being deleted is not a leak: the emulator finishes it on its own
      const status = (await call<{ Table?: { TableStatus?: string } }>("dynamodb", "DescribeTable", { TableName: t }))
        ?.Table?.TableStatus;
      if (status === "DELETING") continue;
      leaks.push(`dynamodb table ${t}`);
      for (let i = 0; i < 20 && (await call("dynamodb", "DeleteTable", { TableName: t })) === null; i++)
        await new Promise((r) => setTimeout(r, 500));
    }
    for (const url of (await call<{ QueueUrls?: string[] }>("sqs", "ListQueues"))?.QueueUrls ?? []) {
      if (!PREFIX.test(url.split("/").pop() ?? "")) continue;
      leaks.push(`sqs queue ${url}`);
      await call("sqs", "DeleteQueue", { QueueUrl: url });
    }
    const streams = await call<{ StreamSummaries?: { StreamName?: string; StreamStatus?: string }[] }>(
      "kinesis",
      "ListStreams",
    );
    // a stream that is already being deleted is not a leak: the emulator finishes it on its own
    const alive = (streams?.StreamSummaries ?? [])
      .filter((x) => x.StreamStatus !== "DELETING")
      .map((x) => x.StreamName);
    for (const n of mine(alive)) {
      leaks.push(`kinesis stream ${n}`);
      await call("kinesis", "DeleteStream", { StreamName: n, EnforceConsumerDeletion: true });
    }
    for (const f of mine(
      (await call<{ Functions?: { FunctionName?: string }[] }>("lambda", "ListFunctions"))?.Functions?.map(
        (x) => x.FunctionName,
      ),
    )) {
      leaks.push(`lambda function ${f}`);
      await call("lambda", "DeleteFunction", { FunctionName: f });
    }
    for (const arn of (await call<{ Topics?: { TopicArn?: string }[] }>("sns", "ListTopics"))?.Topics?.map(
      (x) => x.TopicArn,
    ) ?? []) {
      if (!arn || !PREFIX.test(arn.split(":").pop() ?? "")) continue;
      leaks.push(`sns topic ${arn}`);
      await call("sns", "DeleteTopic", { TopicArn: arn });
    }
    for (const s of mine(
      (await call<{ SecretList?: { Name?: string }[] }>("secretsmanager", "ListSecrets"))?.SecretList?.map(
        (x) => x.Name,
      ),
    )) {
      leaks.push(`secret ${s}`);
      await call("secretsmanager", "DeleteSecret", { SecretId: s, ForceDeleteWithoutRecovery: true });
    }
    for (const g of mine(
      (await call<{ logGroups?: { logGroupName?: string }[] }>("logs", "DescribeLogGroups"))?.logGroups?.map(
        (x) => x.logGroupName,
      ),
    )) {
      leaks.push(`log group ${g}`);
      await call("logs", "DeleteLogGroup", { logGroupName: g });
    }
    // parameter names start with a slash: /e2e-…/app
    const params = (
      await call<{ Parameters?: { Name?: string }[] }>("ssm", "DescribeParameters", { MaxResults: 50 })
    )?.Parameters?.map((x) => x.Name);
    for (const n of (params ?? []).filter((n): n is string => !!n && PREFIX.test(n.replace(/^\//, "")))) {
      leaks.push(`ssm parameter ${n}`);
      await call("ssm", "DeleteParameter", { Name: n });
    }
    await sweepIam(call, leaks);
    await sweepKms(call, leaks);
  } finally {
    await ctx.dispose();
  }
  if (leaks.length)
    throw new Error(`e2e tests leaked ${leaks.length} resource(s) (now removed):\n  ${leaks.join("\n  ")}`);
}

// IAM refuses to delete an entity that still has policies, keys or members, so each is emptied first.
async function sweepIam(call: <T>(svc: string, op: string, input?: unknown) => Promise<T | null>, leaks: string[]) {
  const mine = (n: string | undefined): n is string => !!n && PREFIX.test(n);
  type Principal = { list: string; key: string; field: string; kind: string };
  const kinds: Principal[] = [
    { list: "ListRoles", key: "Roles", field: "RoleName", kind: "Role" },
    { list: "ListUsers", key: "Users", field: "UserName", kind: "User" },
    { list: "ListGroups", key: "Groups", field: "GroupName", kind: "Group" },
  ];
  for (const k of kinds) {
    const out = (await call<Record<string, { [f: string]: string }[]>>("iam", k.list)) ?? {};
    for (const name of (out[k.key] ?? []).map((x) => x[k.field]).filter(mine)) {
      leaks.push(`iam ${k.kind.toLowerCase()} ${name}`);
      const who = { [k.field]: name };
      const attached = await call<{ AttachedPolicies?: { PolicyArn: string }[] }>(
        "iam",
        `ListAttached${k.kind}Policies`,
        who,
      );
      for (const p of attached?.AttachedPolicies ?? [])
        await call("iam", `Detach${k.kind}Policy`, { ...who, PolicyArn: p.PolicyArn });
      const inline = await call<{ PolicyNames?: string[] }>("iam", `List${k.kind}Policies`, who);
      for (const n of inline?.PolicyNames ?? []) await call("iam", `Delete${k.kind}Policy`, { ...who, PolicyName: n });
      if (k.kind === "User") {
        const keys = await call<{ AccessKeyMetadata?: { AccessKeyId: string }[] }>("iam", "ListAccessKeys", who);
        for (const a of keys?.AccessKeyMetadata ?? [])
          await call("iam", "DeleteAccessKey", { ...who, AccessKeyId: a.AccessKeyId });
        const groups = await call<{ Groups?: { GroupName: string }[] }>("iam", "ListGroupsForUser", who);
        for (const g of groups?.Groups ?? [])
          await call("iam", "RemoveUserFromGroup", { ...who, GroupName: g.GroupName });
      }
      if (k.kind === "Group") {
        const g = await call<{ Users?: { UserName: string }[] }>("iam", "GetGroup", who);
        for (const u of g?.Users ?? []) await call("iam", "RemoveUserFromGroup", { ...who, UserName: u.UserName });
      }
      await call("iam", `Delete${k.kind}`, who);
    }
  }
  const policies = await call<{ Policies?: { PolicyName: string; Arn: string }[] }>("iam", "ListPolicies", {
    Scope: "Local",
  });
  for (const p of (policies?.Policies ?? []).filter((x) => mine(x.PolicyName))) {
    leaks.push(`iam policy ${p.PolicyName}`);
    const versions = await call<{ Versions?: { VersionId: string; IsDefaultVersion?: boolean }[] }>(
      "iam",
      "ListPolicyVersions",
      { PolicyArn: p.Arn },
    );
    for (const v of versions?.Versions ?? [])
      if (!v.IsDefaultVersion) await call("iam", "DeletePolicyVersion", { PolicyArn: p.Arn, VersionId: v.VersionId });
    await call("iam", "DeletePolicy", { PolicyArn: p.Arn });
  }
}

// A KMS key cannot be deleted at once (the emulator keeps it, "pending deletion", for good). A key a test left behind
// is one that is not pending: its alias is taken off and its deletion scheduled. A pending key is not a leak.
async function sweepKms(call: <T>(svc: string, op: string, input?: unknown) => Promise<T | null>, leaks: string[]) {
  const aliases = await call<{ Aliases?: { AliasName: string }[] }>("kms", "ListAliases", { Limit: 1000 });
  for (const a of aliases?.Aliases ?? []) {
    if (!PREFIX.test(a.AliasName.replace(/^alias\//, ""))) continue;
    leaks.push(`kms alias ${a.AliasName}`);
    await call("kms", "DeleteAlias", { AliasName: a.AliasName });
  }
  const keys = await call<{ Keys?: { KeyId: string }[] }>("kms", "ListKeys", { Limit: 1000 });
  for (const k of keys?.Keys ?? []) {
    const m = (
      await call<{ KeyMetadata?: { KeyState?: string; Description?: string } }>("kms", "DescribeKey", {
        KeyId: k.KeyId,
      })
    )?.KeyMetadata;
    if (!m || m.KeyState === "PendingDeletion" || !PREFIX.test(m.Description ?? "")) continue;
    leaks.push(`kms key ${k.KeyId} (${m.Description})`);
    await call("kms", "ScheduleKeyDeletion", { KeyId: k.KeyId, PendingWindowInDays: 7 });
  }
}
