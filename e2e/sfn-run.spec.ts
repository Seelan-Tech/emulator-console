import AxeBuilder from "@axe-core/playwright";

import { expect, test, uniq } from "./fixtures";

const TRUST = JSON.stringify({
  Version: "2012-10-17",
  Statement: [{ Effect: "Allow", Principal: { Service: "states.amazonaws.com" }, Action: "sts:AssumeRole" }],
});

test("test one state with an input, then run the workflow and see the path it took", async ({ page, target, call }) => {
  const name = uniq("e2e-sfn-run");
  const role = `${name}-role`;
  let arn = "";
  try {
    const roleArn = (await call("iam", "CreateRole", { RoleName: role, AssumeRolePolicyDocument: TRUST })).Role.Arn;
    const definition = {
      StartAt: "Check",
      States: {
        Check: {
          Type: "Choice",
          Choices: [{ Variable: "$.n", NumericGreaterThan: 1, Next: "Big" }],
          Default: "Small",
        },
        Big: { Type: "Pass", Result: "big", End: true },
        Small: { Type: "Pass", Result: "small", End: true },
      },
    };
    await call("sfn", "CreateStateMachine", { name, roleArn, definition: JSON.stringify(definition) });
    arn = (await call("sfn", "ListStateMachines", {})).stateMachines.find(
      (m: { name: string }) => m.name === name,
    ).stateMachineArn;

    await page.goto(`/t/${target.tid}/sfn-designer/${name}`);
    const diagram = page.getByTestId("sfn-diagram");
    await expect(diagram).toContainText("Check");

    // test the Choice: its input starts with what it reads, and the answer says where it goes
    await diagram.getByRole("button", { name: /^Check/ }).click();
    await page.getByRole("tab", { name: "Test" }).click();
    const input = page.getByRole("textbox", { name: "Test input" });
    await expect(input).toContainText("n");
    await input.fill('{"n": 5}');
    await page.getByRole("button", { name: "Test state" }).click();
    const result = page.getByRole("region", { name: "Test result" });
    await expect(result).toContainText("SUCCEEDED");
    await expect(result).toContainText("Goes next to Big");
    // and without the value it reads, it fails the way a run would, with the explanation
    await input.fill("{}");
    await page.getByRole("button", { name: "Test state" }).click();
    await expect(result).toContainText("FAILED");
    await expect(result).toContainText("Invalid path");

    // test a Pass: its output
    await diagram.getByRole("button", { name: /^Big/ }).click();
    await page.getByRole("tab", { name: "Test" }).click();
    await page.getByRole("button", { name: "Test state" }).click();
    await expect(page.getByRole("region", { name: "Test result" })).toContainText("Nothing comes after it");

    // run it: the dialog starts from what the choices read; give it a value, and watch the run
    await page.getByRole("button", { name: "Run", exact: true }).click();
    const dialog = page.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Execution input" }).fill('{"n": 5}');
    await dialog.getByRole("button", { name: "Start", exact: true }).click();
    const panel = page.getByRole("region", { name: "Run", exact: true });
    await expect(panel).toContainText("SUCCEEDED", { timeout: 30_000 });
    await expect(panel).toContainText("big");
    // the path is on the canvas: Check and Big were entered, Small was not
    await expect(diagram.getByRole("button", { name: /^Check\s*\(succeeded\)/ })).toBeVisible();
    await expect(diagram.getByRole("button", { name: /^Big\s*\(succeeded\)/ })).toBeVisible();
    await expect(diagram.getByRole("button", { name: /^Small(?!\s*\(succeeded\))/ })).toBeVisible();

    // both themes stay readable with the run and a test result on screen
    await diagram.getByRole("button", { name: /^Big/ }).click();
    await page.getByRole("tab", { name: "Test" }).click();
    await page.getByRole("button", { name: "Test state" }).click();
    await expect(page.getByRole("region", { name: "Test result" })).toBeVisible();
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const found = (
        await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()
      ).violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
      expect(found, scheme).toEqual([]);
    }

    // clearing the run takes the marks away
    await page.getByRole("button", { name: "Clear the run" }).click();
    await expect(page.getByRole("region", { name: "Run", exact: true })).toHaveCount(0);
    await expect(diagram.getByRole("button", { name: /^Big\s*\(succeeded\)/ })).toHaveCount(0);
  } finally {
    if (arn) await call("sfn", "DeleteStateMachine", { stateMachineArn: arn }).catch(() => {});
    await call("iam", "DeleteRole", { RoleName: role }).catch(() => {});
  }
});
