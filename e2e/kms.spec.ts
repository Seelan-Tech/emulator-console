import type { Page } from "@playwright/test";

import { expect, test, uniq } from "./fixtures";

const typeInEditor = async (page: Page, text: string, nth = 0) => {
  await page.locator(".cm-content").nth(nth).click();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.insertText(text);
};

type Call = (svc: string, op: string, input?: unknown) => Promise<any>;

// A key cannot be deleted at once: the most a test can do is take its aliases off and schedule its deletion.
async function retire(call: Call, keyId: string | undefined) {
  if (!keyId) return;
  const aliases = await call("kms", "ListAliases", { KeyId: keyId }).catch(() => ({ Aliases: [] }));
  for (const a of aliases.Aliases ?? []) await call("kms", "DeleteAlias", { AliasName: a.AliasName }).catch(() => {});
  await call("kms", "ScheduleKeyDeletion", { KeyId: keyId, PendingWindowInDays: 7 }).catch(() => {});
}

const keyIdOf = async (call: Call, name: string) =>
  (await call("kms", "DescribeKey", { KeyId: `alias/${name}` }).catch(() => null))?.KeyMetadata?.KeyId as
    string | undefined;

test("KMS: create a key, change it, alias, policy, tags, grants, encrypt and decrypt, schedule deletion", async ({
  page,
  target,
  call,
}) => {
  const name = uniq("e2e-kms");
  let keyId: string | undefined;
  try {
    await page.goto(`${target.base}/kms`);
    await page.getByRole("button", { name: "Create key" }).first().click();
    await page.getByLabel("Alias (optional)").fill("a b");
    await expect(page.getByText(/Use letters, digits/)).toBeVisible();
    await page.getByLabel("Alias (optional)").fill(name);
    await page.getByLabel("Description (optional)").fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
    await expect(page).toHaveURL(/kms\/detail\?id=/);
    await expect(page.getByRole("heading", { name })).toBeVisible();
    keyId = await keyIdOf(call, name);
    expect(keyId).toBeTruthy();

    // overview: the state, the description and automatic rotation
    await expect(page.getByText("Enabled", { exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Disable key" }).click();
    await expect(page.getByText("Disabled", { exact: true }).first()).toBeVisible();
    await page.getByRole("button", { name: "Enable key" }).click();
    await expect(page.getByRole("button", { name: "Disable key" })).toBeVisible();
    await page.getByLabel("Description", { exact: true }).fill(`${name} changed`);
    await page.getByRole("button", { name: "Save", exact: true }).click();
    await expect
      .poll(async () => (await call("kms", "DescribeKey", { KeyId: keyId })).KeyMetadata.Description)
      .toBe(`${name} changed`);
    await page.getByRole("switch", { name: "Rotate this key automatically" }).click();
    await expect(page.getByText(/Next rotation on/)).toBeVisible();
    expect((await call("kms", "GetKeyRotationStatus", { KeyId: keyId })).KeyRotationEnabled).toBe(true);
    await page.getByRole("switch", { name: "Rotate this key automatically" }).click();
    await expect(page.getByText(/Between 90 and 2560 days/)).toBeVisible();

    // a second alias
    await page.getByRole("tab", { name: "Aliases" }).click();
    await page.getByLabel("New alias").fill(`${name}-b`);
    await page.getByRole("button", { name: "Add alias" }).click();
    await expect(page.getByRole("cell", { name: `alias/${name}-b`, exact: true })).toBeVisible();
    await page.getByLabel("New alias").fill(name);
    await expect(page.getByText(/already used/)).toBeVisible();
    await page.getByRole("button", { name: `Delete alias alias/${name}-b` }).click();
    await expect(page.getByRole("cell", { name: `alias/${name}-b`, exact: true })).toHaveCount(0);

    // the key policy: one without a Principal is refused before it is sent
    await page.getByRole("tab", { name: "Key policy" }).click();
    await expect(page.getByRole("cell", { name: "kms:*", exact: true })).toBeVisible();
    await typeInEditor(page, '{"Statement":[{"Effect":"Allow","Action":"kms:*"}]}');
    await expect(page.getByText(/needs a Principal/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Save key policy" })).toBeDisabled();
    await typeInEditor(
      page,
      JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Sid: "root",
            Effect: "Allow",
            Principal: { AWS: "arn:aws:iam::000000000000:root" },
            Action: "kms:*",
            Resource: "*",
          },
          {
            Sid: "e2eextra",
            Effect: "Allow",
            Principal: { AWS: "arn:aws:iam::000000000000:user/emulator" },
            Action: "kms:Encrypt",
            Resource: "*",
          },
        ],
      }),
    );
    await page.getByRole("button", { name: "Save key policy" }).click();
    await expect(page.getByRole("cell", { name: "kms:Encrypt", exact: true })).toBeVisible();
    const policy = (await call("kms", "GetKeyPolicy", { KeyId: keyId, PolicyName: "default" })).Policy as string;
    expect(policy).toContain("e2eextra");

    // tags
    await page.getByRole("tab", { name: "Tags" }).click();
    await page.getByLabel("Tag key").fill("env");
    await page.getByLabel("Tag value").fill("dev");
    await page.getByRole("button", { name: "Add tag" }).click();
    await expect(page.getByRole("cell", { name: "env", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Remove tag env" }).click();
    await expect(page.getByRole("cell", { name: "env", exact: true })).toHaveCount(0);

    // a grant
    await page.getByRole("tab", { name: "Grants" }).click();
    await page.getByRole("button", { name: "Create grant" }).first().click();
    await page.getByLabel("Grantee principal (ARN)").fill("nope");
    await expect(page.getByText(/Enter an IAM ARN/)).toBeVisible();
    await page.getByLabel("Grantee principal (ARN)").fill("arn:aws:iam::000000000000:user/emulator");
    await page.getByLabel("Name (optional)").fill("e2e-grant");
    await page.getByRole("checkbox", { name: "Encrypt", exact: true }).click();
    await page.getByRole("checkbox", { name: "Decrypt", exact: true }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Create grant" }).click();
    await expect(page.getByRole("cell", { name: "Decrypt, Encrypt", exact: true })).toBeVisible();
    await page.getByRole("button", { name: "Revoke grant e2e-grant" }).click();
    await page.getByRole("dialog").getByRole("button", { name: "Revoke" }).click();
    await expect(page.getByRole("cell", { name: "Decrypt, Encrypt", exact: true })).toHaveCount(0);

    // use the key: what is encrypted decrypts, but not with another context
    await page.getByRole("tab", { name: "Try it" }).click();
    await page.getByLabel("Text to encrypt").fill("hello kms ✓");
    await page.getByLabel("Encryption context (optional)").fill("app=e2e");
    await page.getByRole("button", { name: "Encrypt", exact: true }).click();
    await expect(page.locator("#kms-cipher-out")).not.toHaveValue("");
    await expect(page.locator("#kms-cipher")).not.toHaveValue("");
    await page.getByRole("button", { name: "Decrypt", exact: true }).click();
    await expect(page.locator("#kms-plain-out")).toHaveValue("hello kms ✓");
    await page.getByLabel("Context to decrypt with (optional)").fill("app=other");
    await page.getByRole("button", { name: "Decrypt", exact: true }).click();
    await expect(page.locator("p[role=alert]")).toBeVisible();
    await expect(page.locator("#kms-plain-out")).toHaveCount(0);

    // schedule deletion, change your mind, schedule it again
    await page.getByRole("tab", { name: "Delete" }).click();
    await page.getByLabel("Waiting period (days)").fill("3");
    await expect(page.getByText("Enter a whole number of days from 7 to 30")).toBeVisible();
    await expect(page.getByRole("button", { name: "Schedule key deletion" })).toBeDisabled();
    await page.getByLabel("Waiting period (days)").fill("7");
    await page.getByRole("button", { name: "Schedule key deletion" }).click();
    await page.getByLabel("Confirmation").fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Schedule deletion" }).click();
    await expect(page.getByRole("status").filter({ hasText: /scheduled for deletion/ })).toBeVisible();
    await expect(page.getByRole("tab", { name: "Try it" })).toHaveCount(0);
    await page.getByRole("button", { name: "Cancel deletion" }).click();
    await expect(page.getByRole("button", { name: "Enable key" })).toBeVisible();
    await page.getByRole("button", { name: "Enable key" }).click();
    await page.getByRole("tab", { name: "Delete" }).click();
    await page.getByRole("button", { name: "Schedule key deletion" }).click();
    await page.getByLabel("Confirmation").fill(name);
    await page.getByRole("dialog").getByRole("button", { name: "Schedule deletion" }).click();
    await expect(page.getByRole("status").filter({ hasText: /scheduled for deletion/ })).toBeVisible();

    // the list hides it until asked
    await page.goto(`${target.base}/kms`);
    await page.getByLabel("Search keys").fill(name);
    await expect(page.getByText(/No key matches/)).toBeVisible();
    await page.getByRole("checkbox").click();
    await expect(page.getByRole("row", { name: new RegExp(name) })).toContainText("Pending deletion");
  } finally {
    await retire(call, keyId ?? (await keyIdOf(call, name)));
  }
});

test("KMS: sign and verify, and make and check a MAC", async ({ page, target, call }) => {
  const name = uniq("e2e-kms-sig");
  const sign = (
    await call("kms", "CreateKey", { KeySpec: "ECC_NIST_P256", KeyUsage: "SIGN_VERIFY", Description: name })
  ).KeyMetadata.KeyId as string;
  const mac = (
    await call("kms", "CreateKey", { KeySpec: "HMAC_256", KeyUsage: "GENERATE_VERIFY_MAC", Description: `${name}-mac` })
  ).KeyMetadata.KeyId as string;
  try {
    await page.goto(`${target.base}/kms/detail?id=${sign}`);
    await page.getByRole("tab", { name: "Try it" }).click();
    await page.getByLabel("Message", { exact: true }).fill("pay 10");
    await page.getByRole("button", { name: "Sign", exact: true }).click();
    await expect(page.locator("#kms-sig-out")).not.toHaveValue("");
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(page.getByText("Signature is valid")).toBeVisible();
    await page.getByLabel("Message", { exact: true }).fill("pay 1000");
    await page.getByRole("button", { name: "Verify", exact: true }).click();
    await expect(page.getByText("Signature does not match")).toBeVisible();

    await page.goto(`${target.base}/kms/detail?id=${mac}`);
    await page.getByRole("tab", { name: "Try it" }).click();
    await page.getByLabel("Message", { exact: true }).fill("hello");
    await page.getByRole("button", { name: "Generate MAC" }).click();
    await expect(page.locator("#kms-mac-out")).not.toHaveValue("");
    await page.getByRole("button", { name: "Verify MAC" }).click();
    await expect(page.getByText("MAC is valid")).toBeVisible();
    await page.getByLabel("Message", { exact: true }).fill("hullo");
    await page.getByRole("button", { name: "Verify MAC" }).click();
    await expect(page.getByText("MAC does not match")).toBeVisible();
  } finally {
    await retire(call, sign);
    await retire(call, mac);
  }
});

test("KMS: an AWS managed key is shown, not changed; an unknown key says so", async ({ page, target, call }) => {
  // the emulator makes alias/aws/ssm when something first needs it
  const name = uniq("e2e-kms-sys");
  const ssmName = `/${name}`;
  await call("ssm", "PutParameter", { Name: ssmName, Value: "x", Type: "SecureString" });
  try {
    const managed = (await call("kms", "DescribeKey", { KeyId: "alias/aws/ssm" })).KeyMetadata.KeyId as string;
    await page.goto(`${target.base}/kms/detail?id=${managed}`);
    await expect(page.getByRole("heading", { name: "aws/ssm" })).toBeVisible();
    await expect(page.getByText(/AWS creates and manages this key/)).toBeVisible();
    await expect(page.getByRole("button", { name: "Disable key" })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Delete" })).toHaveCount(0);
    await expect(page.getByRole("tab", { name: "Try it" })).toHaveCount(0);

    await page.goto(`${target.base}/kms/detail?id=11111111-1111-1111-1111-111111111111`);
    await expect(page.getByText("This key does not exist")).toBeVisible();
  } finally {
    await call("ssm", "DeleteParameter", { Name: ssmName }).catch(() => {});
  }
});
