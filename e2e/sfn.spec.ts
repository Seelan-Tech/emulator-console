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

    // start: the execution finishes, and the page shows it without a reload
    await page.getByRole("button", { name: "Start execution" }).first().click();
    await page.getByRole("button", { name: "Start", exact: true }).click();
    await expect(page.getByRole("row").filter({ hasText: "SUCCEEDED" })).toHaveCount(1, { timeout: 20_000 });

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
    await expect(page.getByRole("row").filter({ hasText: "FAILED" })).toHaveCount(1, { timeout: 20_000 });

    // both screens stay readable in both themes (the code editor included)
    for (const path of [base, `${base}/${good}`]) {
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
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
    for (const r of roles) await call("iam", "DeleteRole", { RoleName: r }).catch(() => {});
  }
});
