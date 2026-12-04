import AxeBuilder from "@axe-core/playwright";

import { expect, test, uniq } from "./fixtures";

const TRUST = JSON.stringify({
  Version: "2012-10-17",
  Statement: [{ Effect: "Allow", Principal: { Service: "states.amazonaws.com" }, Action: "sts:AssumeRole" }],
});

test("an action: add Send message from the palette, pick the queue, fix the role, add a retry, save, and the message arrives", async ({
  page,
  target,
  call,
}) => {
  const name = uniq("e2e-sfn-act");
  const role = `${name}-role`;
  const queueName = `${name}-q`;
  let arn = "";
  let queueUrl = "";
  try {
    queueUrl = (await call("sqs", "CreateQueue", { QueueName: queueName })).QueueUrl;
    // a role Step Functions can assume, with no policy: the designer must notice that it cannot send to the queue
    const roleArn = (await call("iam", "CreateRole", { RoleName: role, AssumeRolePolicyDocument: TRUST })).Role.Arn;
    const original = { StartAt: "First", States: { First: { Type: "Pass", End: true } } };
    await call("sfn", "CreateStateMachine", { name, roleArn, definition: JSON.stringify(original) });
    arn = (await call("sfn", "ListStateMachines", {})).stateMachines.find(
      (m: { name: string }) => m.name === name,
    ).stateMachineArn;

    await page.goto(`/t/${target.tid}/sfn-designer/${name}`);
    const diagram = page.getByTestId("sfn-diagram");
    await expect(diagram).toContainText("First");
    const palette = page.getByRole("complementary", { name: "Add a state" });
    await expect(palette.getByRole("heading", { name: "Actions" })).toBeVisible();

    // drag the action onto the canvas
    await palette
      .getByRole("button", { name: /Send message/ })
      .dragTo(page.getByRole("button", { name: "Insert a state after First" }));
    await expect(diagram).toContainText("Send message");
    await expect(page.getByLabel("State name")).toHaveValue("Send message");

    // the queue is one of the choices (a list of what exists), and is typed in
    const queueField = page.getByLabel("Queue", { exact: true });
    await queueField.fill(queueUrl);
    await queueField.press("Enter");

    // the message: Parameters in the Input tab (a fixed text)
    await page.getByRole("tab", { name: "Input" }).click();
    await page
      .getByRole("textbox", { name: "Parameters" })
      .fill(JSON.stringify({ QueueUrl: queueUrl, MessageBody: "sent by the designer" }));
    await page.getByRole("button", { name: "Apply", exact: true }).click();

    // the role cannot send yet: say so, then fix it with one click
    const banner = page.getByRole("status").filter({ hasText: "does not allow" });
    await expect(banner).toContainText("sqs:SendMessage", { timeout: 15_000 });
    await banner.getByRole("button", { name: "Add permissions" }).click();
    await expect(banner).toHaveCount(0, { timeout: 15_000 });

    // a retry
    await page.getByRole("tab", { name: "Error handling" }).click();
    await page.getByRole("button", { name: /Add retry/ }).click();
    await expect(page.getByLabel("Max attempts")).toHaveValue("3");

    // both themes stay readable: palette with actions, the form, error handling
    for (const tab of ["Configuration", "Input", "Error handling"]) {
      await page.getByRole("tab", { name: tab }).click();
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const found = (
          await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()
        ).violations
          .filter((v) => v.impact === "serious" || v.impact === "critical")
          .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
        expect(found, `${tab} ${scheme}`).toEqual([]);
      }
    }

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0, { timeout: 15_000 });
    const stored = JSON.parse((await call("sfn", "DescribeStateMachine", { stateMachineArn: arn })).definition);
    expect(stored.States["Send message"]).toMatchObject({
      Type: "Task",
      Resource: "arn:aws:states:::sqs:sendMessage",
      Parameters: { QueueUrl: queueUrl, MessageBody: "sent by the designer" },
      Retry: [{ ErrorEquals: ["States.ALL"], MaxAttempts: 3 }],
      End: true,
    });

    // and it runs: the message is on the queue
    const exec = (await call("sfn", "StartExecution", { stateMachineArn: arn, input: "{}" })).executionArn;
    await expect
      .poll(async () => (await call("sfn", "DescribeExecution", { executionArn: exec })).status, { timeout: 30_000 })
      .toBe("SUCCEEDED");
    const got = await call("sqs", "ReceiveMessage", { QueueUrl: queueUrl, WaitTimeSeconds: 2 });
    expect(got.Messages?.[0]?.Body).toBe("sent by the designer");
  } finally {
    if (arn) await call("sfn", "DeleteStateMachine", { stateMachineArn: arn }).catch(() => {});
    await call("iam", "DeleteRolePolicy", { RoleName: role, PolicyName: "designer-actions" }).catch(() => {});
    await call("iam", "DeleteRole", { RoleName: role }).catch(() => {});
    if (queueUrl) await call("sqs", "DeleteQueue", { QueueUrl: queueUrl }).catch(() => {});
  }
});
