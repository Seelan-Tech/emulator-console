import { expect, expectToast, test, uniq } from "./fixtures";

const summary = async (call: <T = any>(svc: string, op: string, input?: unknown) => Promise<T>, name: string) =>
  (await call("kinesis", "DescribeStreamSummary", { StreamName: name })).StreamDescriptionSummary;

test("Kinesis: create a stream, change its settings, delete it with a typed confirmation", async ({
  page,
  target,
  call,
}) => {
  const name = uniq("e2e-k");
  await page.goto(`${target.base}/kinesis`);
  await page.getByRole("button", { name: "Create stream" }).first().click();
  await page.getByLabel("Stream name").fill("bad name");
  await expect(page.getByText(/Letters, digits/)).toBeVisible();
  await page.getByLabel("Stream name").fill(name);
  await page.getByLabel("Shards").fill("2");
  await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  const row = page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
  await expect(row).toBeVisible();

  try {
    await expect(row.getByText("active")).toBeVisible();
    await expect(row.getByText("provisioned")).toBeVisible();
    await expect(row.getByText("24 hours")).toBeVisible();

    await page.goto(`${target.base}/kinesis/${name}`);
    await expect(page.getByTestId("open-shards")).toHaveText("2");

    // retention: out of range is refused, then raised
    await page.getByLabel("Hours").fill("12");
    await expect(page.getByText(/Between 24 and 8760/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Save", exact: true })).toBeDisabled();
    await page.getByLabel("Hours").fill("48");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expectToast(page, "Retention is 2 days");
    await expect.poll(async () => (await summary(call, name)).RetentionPeriodHours).toBe(48);

    // shard-level metrics
    await page.getByRole("checkbox", { name: "IncomingBytes" }).click();
    await page.getByRole("button", { name: "Save metrics" }).click();
    await expectToast(page, "Shard-level metrics saved");
    await expect
      .poll(async () => (await summary(call, name)).EnhancedMonitoring[0].ShardLevelMetrics)
      .toEqual(["IncomingBytes"]);

    // tags: a key that exists is refused
    await page.getByLabel("Tag key").fill("env");
    await page.getByLabel("Tag value").fill("e2e");
    await page.getByRole("button", { name: "Add tag" }).click();
    await expect(page.getByRole("cell", { name: "e2e", exact: true })).toBeVisible();
    await page.getByLabel("Tag key").fill("env");
    await expect(page.getByText(/The tag “env” exists/)).toBeVisible();
    await page.getByRole("button", { name: "Remove tag env" }).click();
    await expect(page.getByRole("cell", { name: "e2e", exact: true })).toHaveCount(0);

    // encryption on, then off (the stream is busy for a moment after each change)
    await page.getByRole("button", { name: "Turn on" }).click();
    await expect(page.getByText(/Encrypted with/)).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("button", { name: "Turn off" })).toBeEnabled({ timeout: 20_000 });
    await page.getByRole("button", { name: "Turn off" }).click();
    await expect(page.getByRole("button", { name: "Turn on" })).toBeVisible({ timeout: 20_000 });
  } finally {
    await page.goto(`${target.base}/kinesis`);
    await expect(row.getByText("active")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: `Delete stream ${name}` }).click();
    await page.getByLabel("Confirmation").fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("link", { name, exact: true })).toHaveCount(0);
  }
});

test("Kinesis: an on-demand stream, found from the command palette", async ({ page, target, call }) => {
  const name = uniq("e2e-k");
  await page.goto(`${target.base}/kinesis`);
  await page.getByRole("button", { name: "Create stream" }).first().click();
  await page.getByLabel("Stream name").fill(name);
  await page.getByLabel("Capacity mode").selectOption("ON_DEMAND");
  await expect(page.getByLabel("Shards")).toHaveCount(0);
  await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  try {
    const row = page.getByRole("row").filter({ has: page.getByRole("link", { name, exact: true }) });
    await expect(row.getByText("on-demand")).toBeVisible();
    await page.goto(target.base);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByPlaceholder(/Search pages/).fill(name);
    await page.getByRole("option", { name: new RegExp(`${name}.*Kinesis stream`) }).click();
    await expect(page).toHaveURL(new RegExp(`/kinesis/${name}$`));
    await expect(page.getByRole("heading", { name })).toBeVisible();
  } finally {
    await call("kinesis", "DeleteStream", { StreamName: name });
  }
});
