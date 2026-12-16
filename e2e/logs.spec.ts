import { expect, expectToast, test, uniq } from "./fixtures";

test("CloudWatch Logs: create a group, send events, filter them, view a stream, retention, tags, delete", async ({
  page,
  target,
  call,
}) => {
  const group = `e2e-${uniq("logs")}/web`; // a slash, like real names
  try {
    await page.goto(`${target.base}/logs`);
    await page.getByRole("button", { name: "Create log group" }).first().click();
    await page.getByLabel("Name").fill("bad name");
    await expect(page.getByText(/Letters, digits/)).toBeVisible();
    await page.getByLabel("Name").fill(group);
    await page.getByLabel("Retention").selectOption("7");
    await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
    await page.getByLabel("Filter log groups").fill(group);
    await expect(page.getByRole("row", { name: new RegExp(group) })).toContainText("7 days");
    await page.getByRole("link", { name: group }).click();
    await expect(page).toHaveURL(/logs\/detail\?name=/);
    await expect(page.getByText("No events in this time window")).toBeVisible();

    // send events to a new stream: the Events tab opens on it
    await page.getByRole("tab", { name: "Send events" }).click();
    await page.getByLabel("Stream", { exact: true }).fill("api-1");
    await page
      .getByRole("textbox", { name: "Events" })
      .fill('{"level":"ERROR","msg":"payment failed"}\nrequest ok\n[WARN] slow query');
    await page.getByRole("button", { name: "Send 3 events" }).click();
    await expectToast(page, "3 events sent");
    await expect(page.getByTestId("log-event")).toHaveCount(3);
    await expect(page.getByLabel("Stream", { exact: true })).toHaveValue("api-1");
    // JSON is formatted and the level colours the row
    await expect(page.getByTestId("log-event").filter({ hasText: "payment failed" })).toHaveAttribute(
      "data-level",
      "error",
    );
    await expect(page.getByTestId("log-event").filter({ hasText: "slow query" })).toHaveAttribute("data-level", "warn");

    // a second stream; the pattern filters across streams
    await call("logs", "CreateLogStream", { logGroupName: group, logStreamName: "worker-1" });
    await call("logs", "PutLogEvents", {
      logGroupName: group,
      logStreamName: "worker-1",
      logEvents: [{ timestamp: Date.now(), message: "job done" }],
    });
    await page.getByLabel("Stream", { exact: true }).selectOption("");
    await page.getByRole("button", { name: "Refresh events" }).click();
    await expect(page.getByTestId("log-event")).toHaveCount(4);
    await page.getByLabel("Filter pattern").fill("job");
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await expect(page.getByTestId("log-event")).toHaveCount(1);
    await expect(page.getByTestId("log-event")).toContainText("job done");
    await page.getByLabel("Filter pattern").fill('{ $.level = "ERROR" }');
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await expect(page.getByTestId("log-event")).toHaveCount(1);
    await expect(page.getByTestId("log-event")).toContainText("payment failed");
    await page.getByLabel("Filter pattern").fill("nothing-like-this");
    await page.getByRole("button", { name: "Filter", exact: true }).click();
    await expect(page.getByText("No events match")).toBeVisible();

    // streams tab: view one stream's events, delete the other
    await page.getByRole("tab", { name: "Streams" }).click();
    await expect(page.getByRole("cell", { name: "worker-1", exact: true })).toBeVisible();
    await page
      .getByRole("row", { name: /worker-1/ })
      .getByRole("button", { name: "View events" })
      .click();
    await expect(page.getByLabel("Stream", { exact: true })).toHaveValue("worker-1");
    await page.getByRole("tab", { name: "Streams" }).click();
    await page.getByRole("button", { name: "Delete stream worker-1" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("cell", { name: "worker-1", exact: true })).toHaveCount(0);

    // settings: retention, tags
    await page.getByRole("tab", { name: "Settings" }).click();
    await page.getByLabel("Retention").selectOption("30");
    await page.getByRole("button", { name: "Save retention" }).click();
    await expect
      .poll(
        async () =>
          (await call("logs", "DescribeLogGroups", { logGroupNamePrefix: group })).logGroups[0].retentionInDays,
      )
      .toBe(30);
    await page.getByLabel("Retention").selectOption("");
    await page.getByRole("button", { name: "Save retention" }).click();
    await expect
      .poll(
        async () =>
          (await call("logs", "DescribeLogGroups", { logGroupNamePrefix: group })).logGroups[0].retentionInDays,
      )
      .toBeUndefined();
    await page.getByLabel("Tag key").fill("env");
    await page.getByLabel("Tag value").fill("dev");
    await page.getByRole("button", { name: "Add tag" }).click();
    await expect(page.getByRole("cell", { name: "env", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Remove tag env" }).click();
    await expect(page.getByRole("cell", { name: "env", exact: true })).toHaveCount(0);

    // delete with typed confirmation, back to the list
    await page.getByRole("button", { name: "Delete log group" }).click();
    await page.getByLabel("Confirmation").fill(group);
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/logs$/);
    await expect(page.getByRole("link", { name: group })).toHaveCount(0);
  } finally {
    await call("logs", "DeleteLogGroup", { logGroupName: group }).catch(() => {});
  }
});

test("CloudWatch Logs: a function's group links back to the function", async ({ page, target, call }) => {
  const group = `/aws/lambda/e2e-${uniq("fn")}`;
  try {
    await call("logs", "CreateLogGroup", { logGroupName: group });
    await page.goto(`${target.base}/logs/detail?name=${encodeURIComponent(group)}`);
    await expect(page.getByRole("link", { name: /Open function e2e-fn/ })).toBeVisible();
  } finally {
    await call("logs", "DeleteLogGroup", { logGroupName: group }).catch(() => {});
  }
});

test("CloudWatch Logs: an unknown group says so", async ({ page, target }) => {
  await page.goto(`${target.base}/logs/detail?name=${encodeURIComponent("e2e-no-such-group")}`);
  await expect(page.getByText("This log group does not exist")).toBeVisible();
});
