import type { Page } from "@playwright/test";

import { expect, expectToast, test, uniq } from "./fixtures";

const typeInEditor = async (page: Page, text: string) => {
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
};

test("Parameter Store: create, new version, history labels, tags, folders, delete", async ({ page, target, call }) => {
  const root = uniq("e2e-ssm");
  const name = `/${root}/app/host`;
  try {
    await page.goto(`${target.base}/ssm`);
    await page.getByRole("button", { name: "Create parameter" }).first().click();
    await page.getByLabel("Name").fill("/bad name");
    await expect(page.getByText(/Letters, digits/)).toBeVisible();
    await page.getByLabel("Name").fill(name);
    await page.getByLabel("Description (optional)").fill("made by e2e");
    await typeInEditor(page, "db.local");
    await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
    await expect(page).toHaveURL(/ssm\/detail\?name=/);
    await expect(page.getByTestId("parameter-value")).toHaveText("db.local");
    await expect(page.getByText("Version 1")).toBeVisible();

    // a new version, prefilled with the current value
    await typeInEditor(page, '{"host":"db2.local"}');
    await page.getByRole("button", { name: "Save new version" }).click();
    await expectToast(page, "New version saved");
    await expect(page.getByTestId("parameter-value")).toContainText('"host": "db2.local"');
    await expect(page.getByText("Version 2")).toBeVisible();
    expect((await call("ssm", "GetParameter", { Name: name })).Parameter.Value).toBe('{"host":"db2.local"}');
    // the description survived
    await expect(page.getByText("made by e2e").first()).toBeVisible();

    // history and labels
    await page.getByRole("tab", { name: "History" }).click();
    await expect(page.getByRole("row", { name: /^2 / })).toBeVisible();
    await page.getByLabel("Version to label").selectOption("1");
    await page.getByLabel("Label", { exact: true }).fill("stable");
    await page.getByRole("button", { name: "Add label" }).click();
    await expect(page.getByRole("button", { name: "Remove label stable from version 1" })).toBeVisible();
    expect((await call("ssm", "GetParameter", { Name: `${name}:stable` })).Parameter.Value).toBe("db.local");
    await page.getByRole("button", { name: "Remove label stable from version 1" }).click();
    await expect(page.getByRole("button", { name: "Remove label stable from version 1" })).toHaveCount(0);

    // tags
    await page.getByRole("tab", { name: "Tags" }).click();
    await page.getByLabel("Tag key").fill("env");
    await page.getByLabel("Tag value").fill("dev");
    await page.getByRole("button", { name: "Add tag" }).click();
    await expect(page.getByRole("cell", { name: "env", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Remove tag env" }).click();
    await expect(page.getByRole("cell", { name: "env", exact: true })).toHaveCount(0);

    // browse by folder, and search
    await call("ssm", "PutParameter", { Name: `/${root}/top`, Type: "String", Value: "x" });
    await page.goto(`${target.base}/ssm`);
    await page.getByRole("link", { name: `${root}/`, exact: true }).click();
    await expect(page.getByRole("link", { name: "top", exact: true })).toBeVisible();
    await page.getByRole("link", { name: "app/", exact: true }).click();
    await expect(page.getByRole("navigation", { name: "Path" })).toContainText(`${root}/app`);
    await expect(page.getByRole("link", { name: "host", exact: true })).toBeVisible();
    await page.getByLabel("Search parameters").fill("app/host");
    await expect(page.getByRole("link", { name })).toBeVisible();
    await page.getByLabel("Search parameters").fill("no-such-parameter");
    await expect(page.getByText("No parameter matches")).toBeVisible();

    // delete with typed confirmation, back to the list
    await page.goto(`${target.base}/ssm/detail?name=${encodeURIComponent(name)}`);
    await page.getByRole("tab", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete parameter" }).click();
    await page.getByLabel("Confirmation").fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/\/ssm$/);
    await expect(call("ssm", "GetParameter", { Name: name })).rejects.toThrow(/ParameterNotFound/);
  } finally {
    await call("ssm", "DeleteParameters", { Names: [name, `/${root}/top`] }).catch(() => {});
  }
});

test("Parameter Store: a SecureString stays hidden until revealed", async ({ page, target, call }) => {
  const name = `/${uniq("e2e-ssm")}/secret`;
  try {
    await call("ssm", "PutParameter", { Name: name, Type: "SecureString", Value: "hunter2" });
    await page.goto(`${target.base}/ssm/detail?name=${encodeURIComponent(name)}`);
    await expect(page.getByTestId("parameter-value")).toHaveCount(0);
    await expect(page.getByLabel("Hidden value")).toBeVisible();
    await page.getByRole("button", { name: "Reveal value" }).click();
    await expect(page.getByTestId("parameter-value")).toHaveText("hunter2");
    await page.getByRole("button", { name: "Hide value" }).click();
    await expect(page.getByTestId("parameter-value")).toHaveCount(0);

    // history values are masked until asked for
    await page.getByRole("tab", { name: "History" }).click();
    await expect(page.getByRole("cell", { name: "hunter2" })).toHaveCount(0);
    await page.getByLabel("Show values").check();
    await expect(page.getByRole("cell", { name: "hunter2" })).toBeVisible();
  } finally {
    await call("ssm", "DeleteParameter", { Name: name }).catch(() => {});
  }
});

test("Parameter Store: an unknown parameter says so", async ({ page, target }) => {
  await page.goto(`${target.base}/ssm/detail?name=${encodeURIComponent("/e2e-no-such/parameter")}`);
  await expect(page.getByText("This parameter does not exist")).toBeVisible();
});
