import AxeBuilder from "@axe-core/playwright";

import { expect, test, uniq } from "./fixtures";

const TRUST = JSON.stringify({
  Version: "2012-10-17",
  Statement: [{ Effect: "Allow", Principal: { Service: "states.amazonaws.com" }, Action: "sts:AssumeRole" }],
});

type Call = (svc: string, op: string, input: unknown) => Promise<any>;

async function machine(call: Call, name: string, definition: object) {
  const role = `${name}-role`;
  const roleArn = (await call("iam", "CreateRole", { RoleName: role, AssumeRolePolicyDocument: TRUST })).Role.Arn;
  await call("sfn", "CreateStateMachine", { name, roleArn, definition: JSON.stringify(definition) });
  const arn = (await call("sfn", "ListStateMachines", {})).stateMachines.find((m: { name: string }) => m.name === name)
    .stateMachineArn as string;
  return { role, arn };
}
async function output(call: Call, arn: string, input: unknown) {
  const exec = (await call("sfn", "StartExecution", { stateMachineArn: arn, input: JSON.stringify(input) }))
    .executionArn;
  await expect
    .poll(async () => (await call("sfn", "DescribeExecution", { executionArn: exec })).status, { timeout: 30_000 })
    .toBe("SUCCEEDED");
  return JSON.parse((await call("sfn", "DescribeExecution", { executionArn: exec })).output);
}
const cleanup = async (call: Call, name: string, arn: string) => {
  if (arn) await call("sfn", "DeleteStateMachine", { stateMachineArn: arn }).catch(() => {});
  await call("iam", "DeleteRole", { RoleName: `${name}-role` }).catch(() => {});
};

test("a Choice and a Parallel: built on the canvas, the rule edited, and the workflow takes each way", async ({
  page,
  target,
  call,
}) => {
  const name = uniq("e2e-sfn-lg");
  let arn = "";
  try {
    ({ arn } = await machine(call, name, { StartAt: "First", States: { First: { Type: "Pass", End: true } } }));
    await page.goto(`/t/${target.tid}/sfn-designer/${name}`);
    const diagram = page.getByTestId("sfn-diagram");
    await expect(diagram).toContainText("First");
    const palette = page.getByRole("complementary", { name: "Add a state" });
    await expect(palette.getByRole("heading", { name: "Logic" })).toBeVisible();

    // drag a Choice after the last state: a rule and two branches
    await palette
      .getByRole("button", { name: "Choice" })
      .dragTo(page.getByRole("button", { name: "Insert a state after First" }));
    await expect(diagram).toContainText("Then");
    await expect(diagram).toContainText("Else");

    // the rule: if $.n is greater than 1
    await page.getByLabel("If this value").fill("$.n");
    await page.getByLabel("If this value").press("Enter");
    await page.getByLabel("Condition").selectOption("NumericGreaterThan");
    await page.getByLabel("Value", { exact: true }).fill("1");
    await page.getByLabel("Value", { exact: true }).press("Enter");
    await expect(diagram).toContainText("$.n > 1");

    // each branch answers: Then is "big", Else is "small" (the Else is then followed by a Parallel)
    for (const [state, text] of [
      ["Then", '"big"'],
      ["Else", '"small"'],
    ] as const) {
      await diagram.getByRole("button", { name: new RegExp(`^${state} `) }).click();
      await page.getByRole("textbox", { name: "Result", exact: true }).fill(text);
      await page.getByRole("button", { name: "Apply", exact: true }).click();
    }
    await page.getByRole("button", { name: "Insert a state after Else" }).click();
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /^Parallel/ })
      .click();
    await expect(page.getByRole("region", { name: /Branch 1 of/ })).toBeVisible();
    await expect(page.getByRole("region", { name: /Branch 2 of/ })).toBeVisible();

    // both themes stay readable with the rules and the branches on screen
    await diagram.getByRole("button", { name: /^Choice / }).click();
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const found = (
        await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()
      ).violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
      expect(found, scheme).toEqual([]);
    }
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    ).toBe(true);

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0, { timeout: 15_000 });
    const stored = JSON.parse((await call("sfn", "DescribeStateMachine", { stateMachineArn: arn })).definition);
    expect(stored.States.Choice.Choices).toEqual([{ Variable: "$.n", NumericGreaterThan: 1, Next: "Then" }]);
    expect(stored.States.Parallel.Branches).toHaveLength(2);

    // it runs both ways
    expect(await output(call, arn, { n: 5 })).toBe("big");
    expect(await output(call, arn, { n: 0 })).toEqual(["small", "small"]);
  } finally {
    await cleanup(call, name, arn);
  }
});

test("a Map: its flow built under the workflow, and it runs once for each item", async ({ page, target, call }) => {
  const name = uniq("e2e-sfn-mp");
  let arn = "";
  try {
    ({ arn } = await machine(call, name, {
      StartAt: "Items",
      States: { Items: { Type: "Pass", Result: [1, 2, 3], End: true } },
    }));
    await page.goto(`/t/${target.tid}/sfn-designer/${name}`);
    const palette = page.getByRole("complementary", { name: "Add a state" });
    await palette.getByRole("button", { name: "Map" }).click();
    await page.getByRole("button", { name: "Insert a state after Items" }).click();
    await expect(page.getByRole("region", { name: /Iterator of/ })).toBeVisible();
    await page.getByLabel("Items path").fill("$");
    await page.getByLabel("Items path").press("Enter");

    // a Wait inside the iterator, from the + after its last state
    await page.getByRole("button", { name: "Insert a state after Process item" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Wait/ }).click();
    await page.getByLabel("Seconds", { exact: true }).fill("0");
    await page.getByLabel("Seconds", { exact: true }).press("Enter");

    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0, { timeout: 15_000 });
    expect(await output(call, arn, {})).toEqual([1, 2, 3]);
  } finally {
    await cleanup(call, name, arn);
  }
});
