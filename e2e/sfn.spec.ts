import AxeBuilder from "@axe-core/playwright";

import { expect, test, uniq } from "./fixtures";

const STATES_TRUST = JSON.stringify({
  Version: "2012-10-17",
  Statement: [{ Effect: "Allow", Principal: { Service: "states.amazonaws.com" }, Action: "sts:AssumeRole" }],
});
const LAMBDA_TRUST = STATES_TRUST.replace("states.amazonaws.com", "lambda.amazonaws.com");
const SQS_TASK = JSON.stringify({
  StartAt: "Send",
  States: {
    Send: {
      Type: "Task",
      Resource: "arn:aws:states:::sqs:sendMessage",
      Parameters: { QueueUrl: "http://localhost/000000000000/none", MessageBody: "hi" },
      End: true,
    },
  },
});

test("a state machine: created with its own role, started, listed with its status; a role Step Functions cannot assume is warned about", async ({
  page,
  target,
  call,
}) => {
  const good = uniq("e2e-sfn-ok");
  const bad = uniq("e2e-sfn-bad");
  const task = uniq("e2e-sfn-task");
  const waiter = uniq("e2e-sfn-wait");
  const queue = uniq("e2e-sfn-q");
  let queueUrl = "";
  const roles = [`${good}-role`, uniq("e2e-sfn-lambda-role")];
  const machines: string[] = [];
  const base = `/t/${target.tid}/sfn`;
  try {
    // create: a bad name is explained, the role is created from the dialog, the template is the default
    await page.goto(base);
    await page.getByRole("button", { name: "Create state machine" }).first().click();
    await page.getByLabel("Name", { exact: true }).fill("not/valid");
    await expect(page.getByRole("alert").first()).toContainText("cannot contain");
    await page.getByLabel("Name", { exact: true }).fill(good);
    await page.getByRole("button", { name: "Create a role" }).click();
    await expect(page.getByLabel("Role ARN")).toHaveValue(new RegExp(`role/${roles[0]}$`));
    await page.getByRole("button", { name: "Create", exact: true }).click();
    machines.push(good);
    await expect(page).toHaveURL(new RegExp(`/sfn/${good}$`));
    await expect(page.getByText("Step Functions can use it")).toBeVisible();

    // start: the execution opens, and shows each state it went through
    await page.getByRole("button", { name: "Start execution" }).first().click();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/sfn/${good}/[^/]+$`));
    await expect(page.getByText("SUCCEEDED", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("sfn-states").getByRole("listitem")).toHaveCount(2);
    await expect(page.getByTestId("sfn-states")).toContainText("Hello");
    await expect(page.getByTestId("sfn-states")).toContainText("Done");
    // the path it took is drawn: the states it entered, with how they ended
    const path = page.getByRole("region", { name: "Path" });
    await expect(path).toContainText("Hello (succeeded)");
    await expect(path).toContainText("Done (succeeded)");
    // a wide diagram scrolls inside its box: it does not widen the page
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    ).toBe(true);
    const executionUrl = page.url();
    // the machine's page lists it, linked to the execution
    await page.goto(`${base}/${good}`);
    await page.getByRole("tab", { name: "Executions" }).click();
    await expect(page.getByRole("row").filter({ hasText: "SUCCEEDED" })).toHaveCount(1);
    // the definition drawn, with its transitions as a table
    await page.getByRole("tab", { name: "Diagram" }).click();
    await expect(page.getByTestId("sfn-diagram")).toContainText("Hello");
    const transitions = page.getByTestId("sfn-transitions").getByRole("row");
    await expect(transitions.filter({ hasText: "Hello" }).filter({ hasText: "Done" })).toHaveCount(1);

    // the list knows the machine and how its last execution went
    await page.goto(base);
    await expect(page.getByRole("row").filter({ hasText: good }).getByText("SUCCEEDED")).toBeVisible();

    // a machine whose role does not trust Step Functions: warned on the page and before a start; the start still runs
    const lambdaRole = (await call("iam", "CreateRole", { RoleName: roles[1], AssumeRolePolicyDocument: LAMBDA_TRUST }))
      .Role.Arn;
    await call("sfn", "CreateStateMachine", { name: bad, definition: SQS_TASK, roleArn: lambdaRole });
    machines.push(bad);
    await page.goto(`${base}/${bad}`);
    await expect(page.getByText("Step Functions cannot assume it")).toBeVisible();
    await page.getByRole("button", { name: "Start execution" }).first().click();
    await expect(page.getByRole("dialog")).toContainText("cannot be assumed by states.amazonaws.com");
    await page.getByRole("button", { name: "Start", exact: true }).click();
    // the failed execution says where and why first, and what to do about it
    const why = page.getByRole("region", { name: "Why it failed" });
    await expect(why).toContainText("Failed in “Send”", { timeout: 20_000 });
    await expect(why).toContainText("not authorized to assume the provided role");
    await expect(why).toContainText("trust policy");
    await expect(page.getByTestId("sfn-states").getByRole("listitem")).toHaveCount(1);
    await expect(page.getByTestId("sfn-states")).toContainText("sqs:sendMessage");
    const failedUrl = page.url();

    // a task with the role the button made: it can call the queue, so the execution succeeds
    queueUrl = (await call("sqs", "CreateQueue", { QueueName: queue })).QueueUrl;
    await call("sfn", "CreateStateMachine", {
      name: task,
      roleArn: `arn:aws:iam::000000000000:role/${roles[0]}`,
      definition: JSON.stringify({
        StartAt: "Send",
        States: {
          Send: {
            Type: "Task",
            Resource: "arn:aws:states:::sqs:sendMessage",
            Parameters: { QueueUrl: queueUrl, MessageBody: "from a state machine" },
            End: true,
          },
        },
      }),
    });
    machines.push(task);
    await page.goto(`${base}/${task}`);
    await page.getByRole("button", { name: "Start execution" }).first().click();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByText("SUCCEEDED", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId("sfn-states")).toContainText("sqs:sendMessage");
    const got = await call("sqs", "ReceiveMessage", { QueueUrl: queueUrl, WaitTimeSeconds: 2 });
    expect(got.Messages?.[0]?.Body).toBe("from a state machine");

    // a running execution can be stopped
    await call("sfn", "CreateStateMachine", {
      name: waiter,
      roleArn: `arn:aws:iam::000000000000:role/${roles[0]}`,
      definition: JSON.stringify({ StartAt: "W", States: { W: { Type: "Wait", Seconds: 120, End: true } } }),
    });
    machines.push(waiter);
    await page.goto(`${base}/${waiter}`);
    await page.getByRole("button", { name: "Start execution" }).first().click();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByText("RUNNING", { exact: true }).first()).toBeVisible({ timeout: 20_000 });
    await page.getByRole("button", { name: "Stop", exact: true }).first().click();
    await page.getByRole("dialog").getByRole("button", { name: "Stop", exact: true }).click();
    await expect(page.getByText("ABORTED", { exact: true }).first()).toBeVisible({ timeout: 20_000 });

    // both screens stay readable in both themes (the code editor included)
    for (const path of [base, `${base}/${good}`, executionUrl, failedUrl]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
      if (path.endsWith(`/${good}`)) await page.getByRole("tab", { name: "Diagram" }).click();
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const found = (
          await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()
        ).violations
          .filter((v) => v.impact === "serious" || v.impact === "critical")
          .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
        expect(found, `${path} ${scheme}`).toEqual([]);
      }
    }

    // delete asks for the name
    await page.goto(base);
    await page.getByRole("button", { name: `Delete state machine ${bad}` }).click();
    await page.getByRole("textbox").last().fill(bad);
    await page.getByRole("button", { name: "Delete", exact: true }).click();
    await expect(page.getByRole("link", { name: bad, exact: true })).toHaveCount(0);
    machines.splice(machines.indexOf(bad), 1);
  } finally {
    for (const name of machines) {
      const arn = (await call("sfn", "ListStateMachines", {}).catch(() => ({ stateMachines: [] }))).stateMachines?.find(
        (m: { name: string }) => m.name === name,
      )?.stateMachineArn;
      if (arn) await call("sfn", "DeleteStateMachine", { stateMachineArn: arn }).catch(() => {});
    }
    if (queueUrl) await call("sqs", "DeleteQueue", { QueueUrl: queueUrl }).catch(() => {});
    await call("iam", "DeleteRolePolicy", { RoleName: roles[0], PolicyName: "task-integrations" }).catch(() => {});
    for (const r of roles) await call("iam", "DeleteRole", { RoleName: r }).catch(() => {});
  }
});
