import AxeBuilder from "@axe-core/playwright";

import { expect, test, uniq } from "./fixtures";

test("the designer: create from a template, edit in the Code view with the emulator's diagnostics, save, Config, a version and an alias", async ({
  page,
  target,
  call,
}) => {
  const name = uniq("e2e-sfn-dz");
  const base = `/t/${target.tid}/sfn-designer`;
  const role = `${name}-role`;
  let arn = "";
  try {
    // the list offers the designer, which starts a new machine on the Code view with a template
    await page.goto(`/t/${target.tid}/sfn`);
    await page.getByRole("link", { name: "Design a state machine" }).click();
    await expect(page).toHaveURL(new RegExp(`${base}$`));
    await expect(page.getByRole("textbox", { name: "State machine definition" })).toContainText("Hello");
    await expect(page.getByRole("button", { name: "Create", exact: true })).toBeDisabled();

    // Config: a name, and a role made right there
    await page.getByRole("tab", { name: "Config" }).click();
    await page.getByLabel("Name", { exact: true }).fill(name);
    await page.getByRole("button", { name: "Create a role" }).click();
    await expect(page.getByLabel("Role ARN")).toHaveValue(new RegExp(`role/${role}$`));
    await page.getByRole("button", { name: "Add tag" }).click();
    await page.getByLabel("Tag 1 key").fill("env");
    await page.getByLabel("Tag 1 value").fill("test");
    await page.getByRole("button", { name: "Create", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`${base}/${name}$`));
    arn = (await call("sfn", "ListStateMachines", {})).stateMachines.find(
      (m: { name: string }) => m.name === name,
    ).stateMachineArn;
    expect((await call("sfn", "ListTagsForResource", { resourceArn: arn })).tags).toEqual([
      { key: "env", value: "test" },
    ]);

    // an existing machine opens on the Design view: a state is picked to see its settings and its definition
    await expect(page.getByTestId("sfn-diagram")).toContainText("Hello");
    await page.getByRole("button", { name: /^Hello Pass/ }).click();
    await expect(page.getByLabel("State name")).toHaveValue("Hello");
    await page.getByRole("tab", { name: "Definition" }).click();
    await expect(page.getByRole("complementary", { name: "State", exact: true })).toContainText('"Type": "Pass"');

    // Code: break it. The emulator's diagnostic names the problem, the state and the line.
    await page.getByRole("tab", { name: "Code" }).click();
    const code = page.locator(".cm-content");
    const broken = JSON.stringify({ StartAt: "A", States: { A: { Type: "Pass", Next: "Nope" } } }, null, 2);
    await code.fill(broken);
    const problems = page.getByTestId("designer-problems");
    await expect(problems).toContainText("checked by the emulator", { timeout: 15_000 });
    await expect(problems).toContainText("Missing 'Next' target: Nope");
    await expect(problems).toContainText("in A");
    await expect(problems).toContainText(/line \d+/);
    await expect(page.getByText("Unsaved changes")).toBeVisible();
    // undo goes back to what was stored, and the problems clear
    await page.getByRole("button", { name: "Undo" }).click();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0);
    await expect(problems).toContainText("None.", { timeout: 15_000 });

    // fix it differently and save: it is stored, and survives a reload
    const fixed = JSON.stringify({ StartAt: "A", States: { A: { Type: "Succeed" } } }, null, 2);
    await code.fill(fixed);
    await expect(problems).toContainText("None.", { timeout: 15_000 });
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0, { timeout: 15_000 });
    expect(JSON.parse((await call("sfn", "DescribeStateMachine", { stateMachineArn: arn })).definition)).toEqual(
      JSON.parse(fixed),
    );
    await page.reload();
    await expect(page.getByTestId("sfn-diagram")).toContainText("Succeed");

    // Config: change a tag and save; publish a version, then an alias that points at it
    await page.getByRole("tab", { name: "Config" }).click();
    await expect(page.getByLabel("Name", { exact: true })).toHaveAttribute("readonly", "");
    await page.getByLabel("Tag 1 value").fill("changed");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect(page.getByText("Unsaved changes")).toHaveCount(0, { timeout: 15_000 });
    expect((await call("sfn", "ListTagsForResource", { resourceArn: arn })).tags).toEqual([
      { key: "env", value: "changed" },
    ]);
    await page.getByRole("button", { name: "Publish version" }).click();
    await expect(page.getByRole("list", { name: "Versions" })).toContainText("version 1");
    await page.getByLabel("Alias name").fill("live");
    await page.getByRole("button", { name: "Create alias" }).click();
    await expect(page.getByRole("list", { name: "Aliases" })).toContainText("live");
    await expect(page.getByRole("list", { name: "Aliases" })).toContainText("version 1");

    // all three views stay readable in both themes
    for (const view of ["Design", "Code", "Config"]) {
      await page.getByRole("tab", { name: view }).click();
      await expect(page.getByRole("tabpanel")).toBeVisible();
      for (const scheme of ["light", "dark"] as const) {
        await page.emulateMedia({ colorScheme: scheme });
        const found = (
          await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()
        ).violations
          .filter((v) => v.impact === "serious" || v.impact === "critical")
          .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
        expect(found, `${view} ${scheme}`).toEqual([]);
      }
    }
    // the page does not scroll sideways
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth),
    ).toBe(true);
  } finally {
    if (arn) {
      await call("sfn", "DeleteStateMachineAlias", { stateMachineAliasArn: `${arn}:live` }).catch(() => {});
      await call("sfn", "DeleteStateMachineVersion", { stateMachineVersionArn: `${arn}:1` }).catch(() => {});
      await call("sfn", "DeleteStateMachine", { stateMachineArn: arn }).catch(() => {});
    }
    await call("iam", "DeleteRolePolicy", { RoleName: role, PolicyName: "task-integrations" }).catch(() => {});
    await call("iam", "DeleteRole", { RoleName: role }).catch(() => {});
  }
});
