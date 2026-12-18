import type { Page } from "@playwright/test";

import { expect, test, uniq } from "./fixtures";

const typeInEditor = async (page: Page, text: string, nth = 0) => {
  await page.locator(".cm-content").nth(nth).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
};

const allow = (action: string) =>
  JSON.stringify({ Version: "2012-10-17", Statement: [{ Effect: "Allow", Action: [action], Resource: "*" }] });

test("IAM roles: create, attach and inline policies, test access, trust, details, delete", async ({
  page,
  target,
  call,
}) => {
  const role = uniq("e2e-iam-role");
  const pol = uniq("e2e-iam-pol");
  const policyArn = (await call("iam", "CreatePolicy", { PolicyName: pol, PolicyDocument: allow("s3:GetObject") }))
    .Policy.Arn;
  try {
    await page.goto(`${target.base}/iam`);
    await page.getByRole("button", { name: "Create role" }).first().click();
    await page.getByLabel("Name").fill("bad name");
    await expect(page.getByText(/Letters, digits/)).toBeVisible();
    await page.getByLabel("Name").fill(role);
    await page.getByLabel("Description (optional)").fill("made by e2e");
    await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
    await expect(page).toHaveURL(/iam\/detail\?kind=role&name=/);
    await expect(page.getByRole("heading", { name: role })).toBeVisible();

    // attach a managed policy, add an inline policy
    await page.getByRole("button", { name: "Attach policy" }).click();
    await page.getByLabel("Policy", { exact: true }).selectOption({ label: pol });
    await page.getByRole("dialog").getByRole("button", { name: "Attach" }).click();
    await expect(page.getByRole("link", { name: pol })).toBeVisible();
    await page.getByRole("button", { name: "Add inline policy" }).click();
    await page.getByLabel("Name").fill("sqs-send");
    await typeInEditor(page, allow("sqs:SendMessage"));
    await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
    await expect(page.getByRole("cell", { name: "sqs-send", exact: true })).toBeVisible();
    const got = await call("iam", "GetRolePolicy", { RoleName: role, PolicyName: "sqs-send" });
    expect(decodeURIComponent(got.PolicyDocument)).toContain("sqs:SendMessage");

    // what the role can do
    await page.getByRole("tab", { name: "Test access" }).click();
    await page.getByLabel("Actions").fill("s3:GetObject\nsqs:SendMessage\nkms:Decrypt");
    await page.getByRole("button", { name: "Test access" }).click();
    await expect(page.getByRole("row", { name: /s3:GetObject/ })).toContainText("Allowed");
    await expect(page.getByRole("row", { name: /sqs:SendMessage/ })).toContainText("Allowed");
    await expect(page.getByRole("row", { name: /kms:Decrypt/ })).toContainText("Not allowed");

    // trust policy
    await page.getByRole("tab", { name: "Trust policy" }).click();
    await expect(page.getByRole("cell", { name: "Service: lambda.amazonaws.com" })).toBeVisible();
    await typeInEditor(page, '{"Statement":[{"Effect":"Allow","Action":"sts:AssumeRole"}]}');
    await expect(page.getByText(/needs a Principal/)).toBeVisible();
    await typeInEditor(
      page,
      '{"Version":"2012-10-17","Statement":[{"Effect":"Allow","Principal":{"Service":"states.amazonaws.com"},"Action":"sts:AssumeRole"}]}',
    );
    await page.getByRole("button", { name: "Save trust policy" }).click();
    await expect(page.getByRole("cell", { name: "Service: states.amazonaws.com" })).toBeVisible();

    // details: description, session length and tags
    await page.getByRole("tab", { name: "Details" }).click();
    await page.getByLabel("Description", { exact: true }).fill("changed");
    await page.getByLabel("Maximum session (seconds)").fill("7200");
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect
      .poll(async () => (await call("iam", "GetRole", { RoleName: role })).Role.MaxSessionDuration)
      .toBe(7200);
    await page.getByLabel("Tag key").fill("env");
    await page.getByLabel("Tag value").fill("dev");
    await page.getByRole("button", { name: "Add tag" }).click();
    await expect(page.getByRole("cell", { name: "env", exact: true })).toBeVisible();

    // detach and delete the inline policy
    await page.getByRole("tab", { name: "Permissions" }).click();
    await page.getByRole("button", { name: `Detach ${pol}` }).click();
    await expect(page.getByRole("link", { name: pol })).toHaveCount(0);
    await page.getByRole("button", { name: "Delete sqs-send" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page.getByRole("cell", { name: "sqs-send", exact: true })).toHaveCount(0);

    // deleting a role that still has policies empties it first
    await page.getByRole("button", { name: "Attach policy" }).click();
    await page.getByLabel("Policy", { exact: true }).selectOption({ label: pol });
    await page.getByRole("dialog").getByRole("button", { name: "Attach" }).click();
    await expect(page.getByRole("link", { name: pol })).toBeVisible();
    await page.getByRole("tab", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete role" }).click();
    await page.getByLabel("Confirmation").fill(role);
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/iam\?tab=roles/);
    await expect(call("iam", "GetRole", { RoleName: role })).rejects.toThrow(/NoSuchEntity/);
  } finally {
    await call("iam", "DetachRolePolicy", { RoleName: role, PolicyArn: policyArn }).catch(() => {});
    await call("iam", "DeleteRolePolicy", { RoleName: role, PolicyName: "sqs-send" }).catch(() => {});
    await call("iam", "DeleteRole", { RoleName: role }).catch(() => {});
    await call("iam", "DeletePolicy", { PolicyArn: policyArn }).catch(() => {});
  }
});

test("IAM users: groups, access keys and delete", async ({ page, target, call }) => {
  const user = uniq("e2e-iam-user");
  const group = uniq("e2e-iam-grp");
  await call("iam", "CreateGroup", { GroupName: group });
  try {
    await page.goto(`${target.base}/iam?tab=users`);
    await page.getByRole("button", { name: "Create user" }).first().click();
    await page.getByLabel("Name").fill(user);
    await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
    await expect(page).toHaveURL(/iam\/detail\?kind=user&name=/);

    await page.getByRole("tab", { name: "Groups" }).click();
    await page.getByLabel("Group to join").selectOption(group);
    await page.getByRole("button", { name: "Join group" }).click();
    await expect(page.getByRole("link", { name: group })).toBeVisible();
    expect((await call("iam", "ListGroupsForUser", { UserName: user })).Groups).toHaveLength(1);

    // the secret of a new key is shown once
    await page.getByRole("tab", { name: "Access keys" }).click();
    await page.getByRole("button", { name: "Create access key" }).click();
    await expect(page.getByText("Copy the secret now")).toBeVisible();
    await expect(page.getByText("Secret access key")).toBeVisible();
    await page.getByRole("button", { name: "Done" }).click();
    await expect(page.getByRole("cell", { name: /^EMULATOR/ })).toBeVisible();
    await page.getByRole("button", { name: "Deactivate" }).click();
    await expect(page.getByRole("cell", { name: "Inactive" })).toBeVisible();

    // deleting the user removes its key and membership; the group stays
    await page.getByRole("tab", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete user" }).click();
    await page.getByLabel("Confirmation").fill(user);
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/iam\?tab=users/);
    await expect(call("iam", "GetUser", { UserName: user })).rejects.toThrow(/NoSuchEntity/);
    expect((await call("iam", "GetGroup", { GroupName: group })).Users).toHaveLength(0);
  } finally {
    const keys = await call("iam", "ListAccessKeys", { UserName: user }).catch(() => null);
    for (const k of keys?.AccessKeyMetadata ?? [])
      await call("iam", "DeleteAccessKey", { UserName: user, AccessKeyId: k.AccessKeyId }).catch(() => {});
    await call("iam", "RemoveUserFromGroup", { UserName: user, GroupName: group }).catch(() => {});
    await call("iam", "DeleteUser", { UserName: user }).catch(() => {});
    await call("iam", "DeleteGroup", { GroupName: group }).catch(() => {});
  }
});

test("IAM groups and policies: members, versions, attached to, delete", async ({ page, target, call }) => {
  const group = uniq("e2e-iam-grp");
  const user = uniq("e2e-iam-user");
  const pol = uniq("e2e-iam-pol");
  await call("iam", "CreateUser", { UserName: user });
  let policyArn = "";
  try {
    await page.goto(`${target.base}/iam?tab=groups`);
    await page.getByRole("button", { name: "Create group" }).first().click();
    await page.getByLabel("Name").fill(group);
    await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
    await expect(page).toHaveURL(/iam\/detail\?kind=group&name=/);
    await page.getByRole("tab", { name: "Members" }).click();
    await page.getByLabel("User to add").selectOption(user);
    await page.getByRole("button", { name: "Add user" }).click();
    await expect(page.getByRole("link", { name: user })).toBeVisible();

    // a policy: create, attach to the group, new version, make the old one default again
    await page.goto(`${target.base}/iam?tab=policies`);
    await page.getByRole("button", { name: "Create policy" }).first().click();
    await page.getByLabel("Name").fill(pol);
    await typeInEditor(page, allow("s3:ListBucket"));
    await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
    await expect(page).toHaveURL(/iam\/detail\?kind=policy&name=/);
    policyArn = (await call("iam", "ListPolicies", { Scope: "Local" })).Policies.find(
      (p: { PolicyName: string }) => p.PolicyName === pol,
    ).Arn;
    await expect(page.getByRole("cell", { name: "s3:ListBucket" })).toBeVisible();
    await call("iam", "AttachGroupPolicy", { GroupName: group, PolicyArn: policyArn });

    await page.getByRole("tab", { name: "Versions" }).click();
    await page.getByRole("button", { name: "New version" }).click();
    await typeInEditor(page, allow("s3:PutObject"));
    await page.getByRole("button", { name: "Save as new version" }).click();
    await expect(page.getByRole("row", { name: /^v2 Default/ })).toBeVisible();
    await page.getByRole("button", { name: "Make v1 the default" }).click();
    await expect(page.getByRole("row", { name: /^v1 Default/ })).toBeVisible();
    await page.getByRole("button", { name: "Delete v2" }).click();
    await expect(page.getByRole("row", { name: /^v2/ })).toHaveCount(0);

    await page.getByRole("tab", { name: "Attached to" }).click();
    await expect(page.getByRole("link", { name: group })).toBeVisible();

    // a policy that is attached cannot be deleted until it is detached
    await page.getByRole("tab", { name: "Delete" }).click();
    await expect(page.getByRole("button", { name: "Delete policy" })).toBeDisabled();
    await call("iam", "DetachGroupPolicy", { GroupName: group, PolicyArn: policyArn });
    await page.reload();
    await page.getByRole("tab", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Delete policy" }).click();
    await page.getByLabel("Confirmation").fill(pol);
    await page.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
    await expect(page).toHaveURL(/iam\?tab=policies/);
    await expect(call("iam", "GetPolicy", { PolicyArn: policyArn })).rejects.toThrow(/NoSuchEntity/);
  } finally {
    if (policyArn) {
      await call("iam", "DetachGroupPolicy", { GroupName: group, PolicyArn: policyArn }).catch(() => {});
      const v = await call("iam", "ListPolicyVersions", { PolicyArn: policyArn }).catch(() => null);
      for (const x of v?.Versions ?? [])
        if (!x.IsDefaultVersion)
          await call("iam", "DeletePolicyVersion", { PolicyArn: policyArn, VersionId: x.VersionId }).catch(() => {});
      await call("iam", "DeletePolicy", { PolicyArn: policyArn }).catch(() => {});
    }
    await call("iam", "RemoveUserFromGroup", { UserName: user, GroupName: group }).catch(() => {});
    await call("iam", "DeleteUser", { UserName: user }).catch(() => {});
    await call("iam", "DeleteGroup", { GroupName: group }).catch(() => {});
  }
});

test("IAM: an unknown role says so", async ({ page, target }) => {
  await page.goto(`${target.base}/iam/detail?kind=role&name=e2e-iam-nope`);
  await expect(page.getByText("This role does not exist")).toBeVisible();
});
