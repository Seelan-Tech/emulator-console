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
