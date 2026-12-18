import type { Page } from "@playwright/test";

import { axe, expect, test, uniq } from "./fixtures";

// Automated WCAG 2 A/AA checks (axe) on the main screens, in both themes. Only serious and critical findings fail:
// axe cannot judge everything, so this is a floor, not a certificate.
async function violations(page: Page) {
  const r = await (await axe(page)).analyze();
  return r.violations
    .filter((v) => v.impact === "serious" || v.impact === "critical")
    .map((v) => `${v.id} (${v.impact}): ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
}

test("main screens have no serious accessibility violations", async ({ page, target }) => {
  const screens = [
    ["workspace", `/`],
    ["target overview", target.base],
    ["S3", `${target.base}/s3`],
    ["DynamoDB", `${target.base}/dynamodb`],
    ["SQS", `${target.base}/sqs`],
    ["Kinesis", `${target.base}/kinesis`],
    ["Lambda", `${target.base}/lambda`],
    ["SNS", `${target.base}/sns`],
    ["message flow", `${target.base}/flow`],
    ["EventBridge", `${target.base}/eventbridge`],
    ["EventBridge default bus", `${target.base}/eventbridge/default`],
    ["Step Functions", `${target.base}/sfn`],
    ["Secrets Manager", `${target.base}/secrets`],
    ["CloudWatch Logs", `${target.base}/logs`],
    ["Parameter Store", `${target.base}/ssm`],
    ["IAM", `${target.base}/iam`],
    ["KMS", `${target.base}/kms`],
    ["operations", `${target.base}/s/ssm`],
    ["fixtures", `/fixtures`],
    ["activity", `/activity`],
  ] as const;
  const found: string[] = [];
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    for (const [name, path] of screens) {
      await page.goto(path);
      await page.waitForLoadState("networkidle");
      found.push(...(await violations(page)).map((v) => `[${theme}] ${name}: ${v}`));
    }
  }
  expect(found).toEqual([]);
});

test("the command palette is accessible", async ({ page, target }) => {
  await page.goto(target.base);
  await page.keyboard.press("ControlOrMeta+k");
  await expect(page.getByTestId("palette")).toBeVisible();
  expect(await violations(page)).toEqual([]);
});

test("a Kinesis stream's tabs are accessible, with records on screen", async ({ page, target, call }) => {
  const name = uniq("e2e-k");
  await call("kinesis", "CreateStream", { StreamName: name, ShardCount: 1 });
  try {
    await expect
      .poll(
        async () =>
          (await call("kinesis", "DescribeStreamSummary", { StreamName: name })).StreamDescriptionSummary.StreamStatus,
      )
      .toBe("ACTIVE");
    await call("kinesis", "PutRecord", { StreamName: name, PartitionKey: "k", Data: { $base64: btoa('{"a":1}') } });
    const found: string[] = [];
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${target.base}/kinesis/${name}`);
      await page.getByRole("button", { name: "Read", exact: true }).click();
      await expect(page.getByTestId("record")).toHaveCount(1);
      for (const tab of [/^Records/, /^Shards/, /^Consumers/, /^Settings/]) {
        await page.getByRole("tab", { name: tab }).click();
        found.push(...(await violations(page)).map((v) => `[${theme}] ${String(tab)}: ${v}`));
      }
    }
    expect(found).toEqual([]);
  } finally {
    await call("kinesis", "DeleteStream", { StreamName: name });
  }
});

test("a log group's tabs are accessible, with events on screen", async ({ page, target, call }) => {
  const group = uniq("e2e-lg");
  await call("logs", "CreateLogGroup", { logGroupName: group });
  await call("logs", "CreateLogStream", { logGroupName: group, logStreamName: "s1" });
  await call("logs", "PutLogEvents", {
    logGroupName: group,
    logStreamName: "s1",
    logEvents: [
      { timestamp: Date.now(), message: '{"level":"ERROR","msg":"boom"}' },
      { timestamp: Date.now(), message: "[WARN] slow" },
    ],
  });
  try {
    const found: string[] = [];
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${target.base}/logs/detail?name=${encodeURIComponent(group)}`);
      await expect(page.getByTestId("log-event")).toHaveCount(2);
      for (const tab of [/^Events/, /^Streams/, /^Send events/, /^Settings/]) {
        await page.getByRole("tab", { name: tab }).click();
        found.push(...(await violations(page)).map((v) => `[${theme}] ${String(tab)}: ${v}`));
      }
    }
    expect(found).toEqual([]);
  } finally {
    await call("logs", "DeleteLogGroup", { logGroupName: group });
  }
});

test("a parameter's tabs are accessible", async ({ page, target, call }) => {
  const name = `/${uniq("e2e-ssm")}/db/host`;
  await call("ssm", "PutParameter", { Name: name, Type: "String", Value: '{"a":1}', Description: "d" });
  await call("ssm", "PutParameter", { Name: name, Type: "String", Value: "b", Overwrite: true });
  await call("ssm", "AddTagsToResource", {
    ResourceType: "Parameter",
    ResourceId: name,
    Tags: [{ Key: "k", Value: "v" }],
  });
  try {
    const found: string[] = [];
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const path of [
        `${target.base}/ssm`,
        `${target.base}/ssm?path=${encodeURIComponent(name.split("/").slice(0, 2).join("/"))}`,
      ]) {
        await page.goto(path);
        await page.waitForLoadState("networkidle");
        found.push(...(await violations(page)).map((v) => `[${theme}] list: ${v}`));
      }
      await page.goto(`${target.base}/ssm/detail?name=${encodeURIComponent(name)}`);
      await expect(page.getByTestId("parameter-value")).toBeVisible();
      for (const tab of [/^Value/, /^History/, /^Tags/, /^Delete/]) {
        await page.getByRole("tab", { name: tab }).click();
        found.push(...(await violations(page)).map((v) => `[${theme}] ${String(tab)}: ${v}`));
      }
    }
    expect(found).toEqual([]);
  } finally {
    await call("ssm", "DeleteParameter", { Name: name });
  }
});

test("IAM screens are accessible", async ({ page, target, call }) => {
  const role = uniq("e2e-iam-role");
  const user = uniq("e2e-iam-user");
  const group = uniq("e2e-iam-grp");
  const pol = uniq("e2e-iam-pol");
  const doc = JSON.stringify({
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Action: ["s3:GetObject"], Resource: "*" }],
  });
  const trust = JSON.stringify({
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
  });
  const arn = (await call("iam", "CreatePolicy", { PolicyName: pol, PolicyDocument: doc })).Policy.Arn;
  await call("iam", "CreateRole", {
    RoleName: role,
    AssumeRolePolicyDocument: trust,
    Tags: [{ Key: "k", Value: "v" }],
  });
  await call("iam", "AttachRolePolicy", { RoleName: role, PolicyArn: arn });
  await call("iam", "PutRolePolicy", { RoleName: role, PolicyName: "inl", PolicyDocument: doc });
  await call("iam", "CreateUser", { UserName: user });
  await call("iam", "CreateGroup", { GroupName: group });
  await call("iam", "AddUserToGroup", { UserName: user, GroupName: group });
  try {
    const found: string[] = [];
    const scan = async (label: string, theme: string, tabs: RegExp[]) => {
      await page.waitForLoadState("networkidle");
      for (const tab of tabs) {
        await page.getByRole("tab", { name: tab }).click();
        found.push(...(await violations(page)).map((v) => `[${theme}] ${label} ${String(tab)}: ${v}`));
      }
    };
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${target.base}/iam`);
      await scan("list", theme, [/^Roles/, /^Users/, /^Groups/, /^Policies/]);
      await page.goto(`${target.base}/iam/detail?kind=role&name=${role}`);
      await scan("role", theme, [/^Permissions/, /^Trust policy/, /^Details/, /^Test access/, /^Delete/]);
      await page.goto(`${target.base}/iam/detail?kind=user&name=${user}`);
      await scan("user", theme, [/^Permissions/, /^Groups/, /^Access keys/, /^Details/, /^Test access/, /^Delete/]);
      await page.goto(`${target.base}/iam/detail?kind=group&name=${group}`);
      await scan("group", theme, [/^Permissions/, /^Members/, /^Delete/]);
      await page.goto(`${target.base}/iam/detail?kind=policy&name=${encodeURIComponent(arn)}`);
      await scan("policy", theme, [/^Document/, /^Versions/, /^Attached to/, /^Delete/]);
    }
    expect(found).toEqual([]);
  } finally {
    await call("iam", "DetachRolePolicy", { RoleName: role, PolicyArn: arn }).catch(() => {});
    await call("iam", "DeleteRolePolicy", { RoleName: role, PolicyName: "inl" }).catch(() => {});
    await call("iam", "DeleteRole", { RoleName: role }).catch(() => {});
    await call("iam", "RemoveUserFromGroup", { UserName: user, GroupName: group }).catch(() => {});
    await call("iam", "DeleteUser", { UserName: user }).catch(() => {});
    await call("iam", "DeleteGroup", { GroupName: group }).catch(() => {});
    await call("iam", "DeletePolicy", { PolicyArn: arn }).catch(() => {});
  }
});

test("KMS screens are accessible", async ({ page, target, call }) => {
  const name = uniq("e2e-kms-a11y");
  const made: string[] = [];
  const make = async (input: Record<string, unknown>) => {
    const id = (await call("kms", "CreateKey", { Description: name, ...input })).KeyMetadata.KeyId as string;
    made.push(id);
    return id;
  };
  const sym = await make({ Tags: [{ TagKey: "k", TagValue: "v" }] });
  await call("kms", "CreateAlias", { AliasName: `alias/${name}`, TargetKeyId: sym });
  await call("kms", "CreateGrant", {
    KeyId: sym,
    GranteePrincipal: "arn:aws:iam::000000000000:user/emulator",
    Operations: ["Encrypt", "Decrypt"],
    Name: "a11y",
  });
  const sig = await make({ KeySpec: "ECC_NIST_P256", KeyUsage: "SIGN_VERIFY" });
  const mac = await make({ KeySpec: "HMAC_256", KeyUsage: "GENERATE_VERIFY_MAC" });
  const gone = await make({});
  await call("kms", "ScheduleKeyDeletion", { KeyId: gone, PendingWindowInDays: 7 });
  try {
    const found: string[] = [];
    const scan = async (label: string, theme: string, tabs: RegExp[]) => {
      await page.waitForLoadState("networkidle");
      for (const tab of tabs) {
        await page.getByRole("tab", { name: tab }).click();
        found.push(...(await violations(page)).map((v) => `[${theme}] ${label} ${String(tab)}: ${v}`));
      }
    };
    for (const theme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: theme });
      await page.goto(`${target.base}/kms`);
      await page.getByRole("checkbox").click();
      await expect(page.getByRole("link", { name })).toBeVisible();
      found.push(...(await violations(page)).map((v) => `[${theme}] list: ${v}`));
      await page.goto(`${target.base}/kms/detail?id=${sym}`);
      await scan("key", theme, [/^Overview/, /^Aliases/, /^Key policy/, /^Tags/, /^Grants/, /^Try it/, /^Delete/]);
      await page.goto(`${target.base}/kms/detail?id=${sig}`);
      await scan("signing key", theme, [/^Try it/]);
      await page.goto(`${target.base}/kms/detail?id=${mac}`);
      await scan("MAC key", theme, [/^Try it/]);
      await page.goto(`${target.base}/kms/detail?id=${gone}`);
      await scan("pending key", theme, [/^Overview/]);
    }
    expect(found).toEqual([]);
  } finally {
    await call("kms", "DeleteAlias", { AliasName: `alias/${name}` }).catch(() => {});
    for (const id of made)
      await call("kms", "ScheduleKeyDeletion", { KeyId: id, PendingWindowInDays: 7 }).catch(() => {});
  }
});

test("the primary button stays readable under the pointer, in both themes", async ({ page, target }) => {
  await page.goto(`${target.base}/kinesis`);
  await page.waitForLoadState("networkidle");
  const found: string[] = [];
  for (const theme of ["light", "dark"] as const) {
    await page.emulateMedia({ colorScheme: theme });
    await page.getByRole("button", { name: "Create stream" }).first().hover();
    await page.waitForTimeout(400); // the colour is eased in
    found.push(...(await violations(page)).map((v) => `[${theme}] ${v}`));
  }
  expect(found).toEqual([]);
});
