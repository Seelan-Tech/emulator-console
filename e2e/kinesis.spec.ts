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
    await page.getByRole("tab", { name: "Settings" }).click();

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
    // a stream cannot be deleted while it is updating, and the list may still show an earlier status
    await expect.poll(async () => (await summary(call, name)).StreamStatus, { timeout: 30_000 }).toBe("ACTIVE");
    await page.goto(`${target.base}/kinesis`);
    await expect(row.getByText("active")).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: `Delete stream ${name}` }).click();
    await page.getByLabel("Confirmation").fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    // The emulator may keep a deleted stream as "deleting" for a while (longer on a busy CI machine): what is under
    // test is that the delete was accepted, so the stream is gone or says it is being deleted.
    await expect(async () => {
      const gone = (await page.getByRole("link", { name, exact: true }).count()) === 0;
      const deleting = (await row.getByText("deleting").count()) > 0;
      expect(gone || deleting).toBe(true);
    }).toPass({ timeout: 30_000 });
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

test("Kinesis: put records, read them back per shard, see shards close after a reshard", async ({
  page,
  target,
  call,
}) => {
  const name = uniq("e2e-k");
  await call("kinesis", "CreateStream", { StreamName: name, ShardCount: 2 });
  const active = async () =>
    (await call("kinesis", "DescribeStreamSummary", { StreamName: name })).StreamDescriptionSummary.StreamStatus ===
    "ACTIVE";
  try {
    await expect.poll(active, { timeout: 20_000 }).toBe(true);
    await page.goto(`${target.base}/kinesis/${name}`);

    // one JSON record, then 20 copies whose keys are numbered so both shards get some
    await page.getByLabel("Partition key").fill("order");
    await page.getByLabel("Data is").selectOption("json");
    await page.getByLabel("Data", { exact: true }).fill('{"order":42}');
    await page.getByRole("button", { name: "Put record" }).click();
    await expectToast(page, /^Put 1 record on shardId-/);
    await page.getByLabel("Partition key").fill("bulk");
    await page.getByLabel("Copies").fill("20");
    await page.getByRole("checkbox", { name: "Number the partition keys" }).click();
    await page.getByRole("button", { name: "Put 20 records" }).click();
    await expectToast(page, "Put 20 records");

    // a record of bytes that are not text, put with the API
    await call("kinesis", "PutRecord", {
      StreamName: name,
      PartitionKey: "bin",
      Data: { $base64: "//4A" },
      ExplicitHashKey: "0",
    });

    // read both shards from the start: 22 records in all, the JSON one decoded
    let total = 0;
    let sawJson = false;
    let sawBinary = false;
    for (const shard of ["shardId-000000000000", "shardId-000000000001"]) {
      await page.getByLabel("Shard", { exact: true }).selectOption(shard);
      await page.getByRole("textbox", { name: "Records", exact: true }).fill("50");
      await page.getByRole("button", { name: "Read", exact: true }).click();
      await expect(page.getByTestId("records")).toBeVisible();
      await expect(page.getByRole("status").filter({ hasText: `records from ${shard}` })).toBeVisible();
      total += await page.getByTestId("record").count();
      sawJson ||= await page
        .getByTestId("record-data")
        .filter({ hasText: '"order": 42' })
        .count()
        .then((n) => n > 0);
      sawBinary ||= await page
        .getByText("binary, shown as base64")
        .count()
        .then((n) => n > 0);
    }
    expect(total).toBe(22);
    expect(sawJson).toBe(true);
    expect(sawBinary).toBe(true);

    // a small page, then Next reads on from it
    await page.getByLabel("Shard", { exact: true }).selectOption("shardId-000000000000");
    await page.getByRole("textbox", { name: "Records", exact: true }).fill("2");
    await page.getByRole("button", { name: "Read", exact: true }).click();
    await expect(page.getByTestId("record")).toHaveCount(2);
    const first = await page.getByTestId("record").first().textContent();
    await page.getByRole("button", { name: "Next 2" }).click();
    await expect(page.getByTestId("record").first()).not.toHaveText(first!);

    // reshard: the two shards close and four open
    await call("kinesis", "UpdateShardCount", {
      StreamName: name,
      TargetShardCount: 4,
      ScalingType: "UNIFORM_SCALING",
    });
    await expect.poll(active, { timeout: 30_000 }).toBe(true);
    await page.goto(`${target.base}/kinesis/${name}`);
    await page.getByRole("tab", { name: /^Shards/ }).click();
    await expect(page.getByText("4 open, 2 closed")).toBeVisible();
    await expect(page.getByRole("cell", { name: "closed" })).toHaveCount(2);
  } finally {
    await expect
      .poll(active, { timeout: 30_000 })
      .toBe(true)
      .catch(() => {});
    await call("kinesis", "DeleteStream", { StreamName: name });
  }
});

test("Kinesis: register and deregister a consumer, change the shard count and the mode", async ({
  page,
  target,
  call,
}) => {
  const name = uniq("e2e-k");
  await call("kinesis", "CreateStream", { StreamName: name, ShardCount: 2 });
  const status = async () => (await summary(call, name)).StreamStatus as string;
  const active = async () => (await status()) === "ACTIVE";
  try {
    await expect.poll(active, { timeout: 20_000 }).toBe(true);
    await page.goto(`${target.base}/kinesis/${name}`);

    // consumers: a name that is not valid is refused, one is registered, becomes active, and is deregistered after asking
    await page.getByRole("tab", { name: /^Consumers/ }).click();
    await expect(page.getByText("No consumers")).toBeVisible();
    await page.getByLabel("Consumer name").fill("bad name");
    await expect(page.getByText(/Letters, digits/)).toBeVisible();
    await page.getByLabel("Consumer name").fill("fanout");
    await page.getByRole("button", { name: "Register consumer" }).click();
    const row = page.getByRole("row").filter({ hasText: "fanout" });
    await expect(row.getByText("active")).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole("tab", { name: "Consumers (1)" })).toBeVisible();
    await page.getByLabel("Consumer name").fill("fanout");
    await expect(page.getByText(/A consumer named “fanout” exists/)).toBeVisible();
    await page.getByRole("button", { name: "Deregister consumer fanout" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Deregister" }).click();
    await expect(page.getByText("No consumers")).toBeVisible({ timeout: 20_000 });

    // capacity: more than double is refused, then 4 shards; the old ones close
    await page.getByRole("tab", { name: "Settings" }).click();
    await page.getByLabel(/New shard count/).fill("5");
    await expect(page.getByText(/at most double the shards: up to 4/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Change shard count" })).toBeDisabled();
    await page.getByLabel(/New shard count/).fill("4");
    await page.getByRole("button", { name: "Change shard count" }).click();
    await expectToast(page, "Changing to 4 shards");
    await expect.poll(async () => (await summary(call, name)).OpenShardCount, { timeout: 30_000 }).toBe(4);
    await expect.poll(active, { timeout: 30_000 }).toBe(true);
    await page.getByRole("tab", { name: /^Shards/ }).click();
    await expect(page.getByText("4 open, 2 closed")).toBeVisible();

    // mode: to on-demand, where the shard count form goes away
    await page.getByRole("tab", { name: "Settings" }).click();
    await expect(page.getByRole("button", { name: "Switch to on-demand" })).toBeEnabled({ timeout: 20_000 });
    await page.getByRole("button", { name: "Switch to on-demand" }).click();
    await expect
      .poll(async () => (await summary(call, name)).StreamModeDetails.StreamMode, { timeout: 30_000 })
      .toBe("ON_DEMAND");
    await expect(page.getByRole("button", { name: "Switch to provisioned" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByLabel(/New shard count/)).toHaveCount(0);
  } finally {
    await expect
      .poll(active, { timeout: 30_000 })
      .toBe(true)
      .catch(() => {});
    await call("kinesis", "DeleteStream", { StreamName: name, EnforceConsumerDeletion: true });
  }
});
