import { randomBytes } from "node:crypto";

import AxeBuilder from "@axe-core/playwright";
import { expect, type Page, test as base } from "@playwright/test";

type Target = { tid: string; base: string };

// Every test starts with the auto-created "Local emulator" target resolved.
export const test = base.extend<{
  target: Target;
  call: <T = any>(svc: string, op: string, input?: unknown) => Promise<T>;
}>({
  target: async ({ page }, use) => {
    await page.goto("/"); // loading the Targets page creates the Local emulator target when its credentials are mounted
    const targets = await (await page.request.get("/api/targets")).json();
    const tid = targets.find((t: any) => t.name === "Local emulator")?.id;
    if (!tid) throw new Error("Local emulator target missing: is the stack running with the emulator's files mounted?");
    await use({ tid, base: `/t/${tid}` });
  },
  // Direct API access for arranging state and asserting results, independent of the UI under test.
  call: async ({ page, target }, use) => {
    await use(async (svc, op, input = {}) => {
      const r = await page.request.post(`/api/targets/${target.tid}/${svc}/${op}`, { data: input });
      const j = await r.json();
      if (!j.ok) throw new Error(`${svc}.${op}: ${j.error?.name}: ${j.error?.message}`);
      return j.output;
    });
  },
});

export { expect };
export const uniq = (prefix: string) => `${prefix}-${Date.now().toString(36)}${randomBytes(2).toString("hex")}`;

export async function expectToast(page: Page, text: string | RegExp) {
  await expect(page.locator("[data-sonner-toast]").filter({ hasText: text }).first()).toBeVisible();
}

// A table can't be deleted while it is still CREATING (the emulator rejects it), so cleanup must wait and retry
// instead of swallowing the error, or the table leaks into the next run.
export async function deleteTableReliably(
  call: (svc: string, op: string, input?: unknown) => Promise<any>,
  name: string,
) {
  for (let i = 0; i < 40; i++) {
    try {
      await call("dynamodb", "DeleteTable", { TableName: name });
      return;
    } catch (e) {
      if (/ResourceNotFound/.test(String(e))) return;
      await new Promise((r) => setTimeout(r, 500));
    }
  }
}

// An accessibility scan (WCAG 2 A and AA). A toast that is still fading in or out has a colour that is neither its own
// nor the page's, so a scan waits until the toasts are gone: they leave by themselves after a few seconds.
export async function axe(page: Page) {
  await expect(page.locator("[data-sonner-toast]")).toHaveCount(0, { timeout: 20_000 });
  return new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]);
}

// Newer emulators check that a function's role exists and trusts Lambda, so specs that call CreateFunction directly
// make sure the shared role the console also defaults to is there (idempotent; the console creates it the same way).
export const LAMBDA_ROLE_ARN = "arn:aws:iam::000000000000:role/lambda-role";
export async function ensureLambdaRole(call: (svc: string, op: string, input?: unknown) => Promise<any>) {
  await call("iam", "GetRole", { RoleName: "lambda-role" }).catch(async () => {
    await call("iam", "CreateRole", {
      RoleName: "lambda-role",
      AssumeRolePolicyDocument: JSON.stringify({
        Version: "2012-10-17",
        Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
      }),
    });
    // without these the function writes no CloudWatch logs
    await call("iam", "PutRolePolicy", {
      RoleName: "lambda-role",
      PolicyName: "logs",
      PolicyDocument: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action: ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
            Resource: "*",
          },
        ],
      }),
    });
  });
}
