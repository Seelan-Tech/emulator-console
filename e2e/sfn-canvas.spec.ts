import AxeBuilder from "@axe-core/playwright";

import { expect, test, uniq } from "./fixtures";

const TRUST = JSON.stringify({
  Version: "2012-10-17",
  Statement: [{ Effect: "Allow", Principal: { Service: "states.amazonaws.com" }, Action: "sts:AssumeRole" }],
});

test("the canvas: add states by drag, click and keyboard, change their settings, delete one, save, and the workflow runs", async ({
  page,
  target,
  call,
}) => {
  const name = uniq("e2e-sfn-cv");
  const role = `${name}-role`;
  let arn = "";
  try {
    const roleArn = (await call("iam", "CreateRole", { RoleName: role, AssumeRolePolicyDocument: TRUST })).Role.Arn;
    // a definition with fields the canvas has no form for: they must come out as they went in
    const original = {
      Comment: "built on the canvas",
      TimeoutSeconds: 120,
      StartAt: "First",
      States: { First: { Type: "Pass", Comment: "kept", Result: { x: [1, { y: null }] }, End: true } },
    };
    await call("sfn", "CreateStateMachine", { name, roleArn, definition: JSON.stringify(original) });
    arn = (await call("sfn", "ListStateMachines", {})).stateMachines.find(
      (m: { name: string }) => m.name === name,
    ).stateMachineArn;

    await page.goto(`/t/${target.tid}/sfn-designer/${name}`);
    const diagram = page.getByTestId("sfn-diagram");
    await expect(diagram).toContainText("First");
    const kind = (k: string) =>
      page.getByRole("complementary", { name: "Add a state" }).getByRole("button", { name: k });

    // drag Wait from the palette onto the + after the last state
    await kind("Wait").dragTo(page.getByRole("button", { name: "Insert a state after First" }));
    await expect(diagram).toContainText("Wait");
    // the new state is picked: its name is in the inspector. Make it a one-second wait called Pause.
    await expect(page.getByLabel("State name")).toHaveValue("Wait");
    await page.getByLabel("Seconds", { exact: true }).fill("1");
    await page.getByLabel("Seconds", { exact: true }).press("Enter");
    await page.getByLabel("State name").fill("Pause");
    await page.getByLabel("State name").press("Enter");
    await expect(diagram).toContainText("Pause");

    // a click on a + on the line, then a choice of state
    await page.getByRole("button", { name: "Insert a state between First and Pause" }).click();
    await page.getByRole("dialog").getByRole("button", { name: /Pass/ }).click();
    await expect(page.getByLabel("State name")).toHaveValue("Pass");

    // the keyboard: focus the + after Pause, Enter, choose Succeed
    await page.getByRole("button", { name: "Insert a state after Pause" }).focus();
    await page.keyboard.press("Enter");
    await page
      .getByRole("dialog")
      .getByRole("button", { name: /Succeed/ })
      .click();
    await expect(diagram).toContainText("Succeed");

    // a picked-up state: click Pass in the palette, then a + (it is put down once placed)
    await kind("Pass").click();
    await expect(kind("Pass")).toHaveAttribute("aria-pressed", "true");
    await page.getByRole("button", { name: "Insert a state at the start, before First" }).click();
    await expect(kind("Pass")).toHaveAttribute("aria-pressed", "false");
    await expect(page.getByLabel("State name")).toHaveValue("Pass 2");

    // delete the Pass that was added at the start: the line joins up again
    await page.getByRole("button", { name: "Delete state Pass 2" }).click();
    await expect(diagram).not.toContainText("Pass 2");

    // Input and Output: a path field checks what is typed
    await page.getByRole("button", { name: /^Pass Pass/ }).click();
    await page.getByRole("tab", { name: "Output" }).click();
    await page.getByLabel("Output path").fill("nope");
    await page.getByLabel("Output path").press("Enter");
    await expect(page.getByRole("complementary", { name: "State", exact: true }).getByRole("alert")).toContainText(
      "A path starts with $",
    );
    await page.getByLabel("Output path").fill("$");
    await page.getByLabel("Output path").press("Enter");

    // both themes stay readable with a state picked and the palette in use
    for (const tab of ["Configuration", "Input", "Output", "Definition"]) {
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
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    ).toBe(true);

    // save: what was changed is stored, and everything else is as it was
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0, { timeout: 15_000 });
    const stored = JSON.parse((await call("sfn", "DescribeStateMachine", { stateMachineArn: arn })).definition);
    expect(stored.Comment).toBe("built on the canvas");
    expect(stored.TimeoutSeconds).toBe(120);
    expect(stored.StartAt).toBe("First");
    expect(Object.keys(stored.States)).toEqual(["First", "Pass", "Pause", "Succeed"]);
    expect(stored.States.First).toEqual({
      Type: "Pass",
      Comment: "kept",
      Result: { x: [1, { y: null }] },
      Next: "Pass",
    });
    expect(stored.States.Pause).toEqual({ Type: "Wait", Seconds: 1, Next: "Succeed" });
    expect(stored.States.Succeed).toEqual({ Type: "Succeed" });

    // and it runs
    const exec = (await call("sfn", "StartExecution", { stateMachineArn: arn, input: "{}" })).executionArn;
    await expect
      .poll(async () => (await call("sfn", "DescribeExecution", { executionArn: exec })).status, { timeout: 20_000 })
      .toBe("SUCCEEDED");
  } finally {
    if (arn) await call("sfn", "DeleteStateMachine", { stateMachineArn: arn }).catch(() => {});
    await call("iam", "DeleteRole", { RoleName: role }).catch(() => {});
  }
});
