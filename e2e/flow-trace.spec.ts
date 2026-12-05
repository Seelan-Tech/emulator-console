import { makeZip } from "../src/features/lambda/zip";
import { axe, expect, test, uniq } from "./fixtures";

const policyFor = (queueArn: string, service: string, sourceArn: string) =>
  JSON.stringify({
    Version: "2012-10-17",
    Statement: [
      {
        Effect: "Allow",
        Principal: { Service: service },
        Action: "sqs:SendMessage",
        Resource: queueArn,
        Condition: { ArnEquals: { "aws:SourceArn": sourceArn } },
      },
    ],
  });

test("trace a message from a topic: it arrives where allowed, is said to be blocked where not, and the queues are left as they were", async ({
  page,
  target,
  call,
}) => {
  const names = { topic: uniq("e2e-tr-t"), ok: uniq("e2e-tr-ok"), blocked: uniq("e2e-tr-no") };
  const urls: Record<string, string> = {};
  let topicArn = "";
  try {
    topicArn = (await call("sns", "CreateTopic", { Name: names.topic })).TopicArn;
    const arns: Record<string, string> = {};
    for (const key of ["ok", "blocked"] as const) {
      urls[key] = (await call("sqs", "CreateQueue", { QueueName: names[key] })).QueueUrl;
      arns[key] = (
        await call("sqs", "GetQueueAttributes", { QueueUrl: urls[key], AttributeNames: ["QueueArn"] })
      ).Attributes.QueueArn;
    }
    await call("sqs", "SetQueueAttributes", {
      QueueUrl: urls.ok,
      Attributes: { Policy: policyFor(arns.ok!, "sns.amazonaws.com", topicArn) },
    });
    await call("sns", "Subscribe", { TopicArn: topicArn, Protocol: "sqs", Endpoint: arns.ok });
    await call("sns", "Subscribe", { TopicArn: topicArn, Protocol: "sqs", Endpoint: arns.blocked });

    await page.goto(`/t/${target.tid}/flow`);
    await expect(page.getByTestId("flow-card").filter({ hasText: names.topic })).toHaveCount(1);
    await page.getByRole("button", { name: "Trace a message" }).click();
    const panel = page.getByRole("region", { name: "Trace a message" });
    await expect(panel.getByText(/sends a real message/i)).toBeVisible();
    await panel.getByLabel("Send to").selectOption({ label: `${names.topic} (SNS topic)` });
    await panel.getByLabel("Wait up to").selectOption("5");
    await panel.getByLabel("Message").fill('{"order": 42}');
    await panel.getByRole("button", { name: "Send and trace" }).click();

    const result = panel.getByTestId("trace-result");
    const row = (name: string) => result.getByRole("row").filter({ hasText: name });
    await expect(row(names.ok)).toContainText("arrived", { timeout: 30_000 });
    await expect(row(names.blocked)).toContainText("blocked");
    await expect(row(names.blocked)).toContainText("policy does not let this topic send to it");
    await expect(panel.getByText("Arrived at 1 of 2 places, 1 blocked before it was sent.")).toBeVisible();

    // the diagram says it too
    const diagram = page.getByTestId("flow-card").filter({ hasText: names.topic }).getByTestId("flow-diagram");
    await expect(diagram).toContainText("arrived");
    await expect(diagram).toContainText("blocked");

    // it only peeked: the message is still in the queue, and nothing was received
    const attrs = (
      await call("sqs", "GetQueueAttributes", {
        QueueUrl: urls.ok,
        AttributeNames: ["ApproximateNumberOfMessages", "ApproximateNumberOfMessagesNotVisible"],
      })
    ).Attributes;
    expect(attrs.ApproximateNumberOfMessages).toBe("1");
    expect(attrs.ApproximateNumberOfMessagesNotVisible).toBe("0");

    // the trace and its colours are readable in both themes
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const found = (await (await axe(page)).analyze()).violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
      expect(found, scheme).toEqual([]);
    }

    // clearing it takes the result off the page
    await panel.getByRole("button", { name: "Clear the trace" }).click();
    await expect(panel.getByTestId("trace-result")).toHaveCount(0);
    await expect(diagram).not.toContainText("arrived");

    // the trace was a send like any other: it is in the activity log
    await page.goto(`/activity?all=1`);
    await expect(page.getByRole("row").filter({ hasText: "Publish" }).first()).toBeVisible();
  } finally {
    for (const url of Object.values(urls)) await call("sqs", "DeleteQueue", { QueueUrl: url }).catch(() => {});
    if (topicArn) await call("sns", "DeleteTopic", { TopicArn: topicArn }).catch(() => {});
  }
});

test("trace an event to a bus: a rule that does not match the event is the reason, and the right event arrives", async ({
  page,
  target,
  call,
}) => {
  const bus = uniq("e2e-tr-bus");
  const queue = uniq("e2e-tr-q");
  let url = "";
  const rule = "orders";
  try {
    url = (await call("sqs", "CreateQueue", { QueueName: queue })).QueueUrl;
    const queueArn = (await call("sqs", "GetQueueAttributes", { QueueUrl: url, AttributeNames: ["QueueArn"] }))
      .Attributes.QueueArn as string;
    await call("eventbridge", "CreateEventBus", { Name: bus });
    const ruleArn = (
      await call("eventbridge", "PutRule", {
        Name: rule,
        EventBusName: bus,
        EventPattern: JSON.stringify({ source: ["demo.shop"] }),
      })
    ).RuleArn as string;
    await call("sqs", "SetQueueAttributes", {
      QueueUrl: url,
      Attributes: { Policy: policyFor(queueArn, "events.amazonaws.com", ruleArn) },
    });
    await call("eventbridge", "PutTargets", { Rule: rule, EventBusName: bus, Targets: [{ Id: "q", Arn: queueArn }] });

    await page.goto(`/t/${target.tid}/flow`);
    await page.getByRole("button", { name: "Trace a message" }).click();
    const panel = page.getByRole("region", { name: "Trace a message" });
    await panel.getByLabel("Send to").selectOption({ label: `${bus} (event bus)` });
    // the form starts from an event the rule matches
    await expect(panel.getByLabel("Event source")).toHaveValue("demo.shop");
    await panel.getByLabel("Wait up to").selectOption("5");

    // an event from somewhere else does not match the rule
    await panel.getByLabel("Event source").fill("other.app");
    await panel.getByRole("button", { name: "Send and trace" }).click();
    const result = panel.getByTestId("trace-result");
    const row = result.getByRole("row").filter({ hasText: queue });
    await expect(row).toContainText("not seen", { timeout: 30_000 });
    await expect(row).toContainText(`does not match the pattern of the rule “${rule}”`);

    // the event the rule matches arrives
    await panel.getByRole("button", { name: "Clear the trace" }).click();
    await panel.getByLabel("Event source").fill("demo.shop");
    await panel.getByRole("button", { name: "Send and trace" }).click();
    await expect(result.getByRole("row").filter({ hasText: queue })).toContainText("arrived", { timeout: 30_000 });
  } finally {
    await call("eventbridge", "RemoveTargets", { Rule: rule, EventBusName: bus, Ids: ["q"] }).catch(() => {});
    await call("eventbridge", "DeleteRule", { Name: rule, EventBusName: bus }).catch(() => {});
    await call("eventbridge", "DeleteEventBus", { Name: bus }).catch(() => {});
    if (url) await call("sqs", "DeleteQueue", { QueueUrl: url }).catch(() => {});
  }
});

test("trace a message to a function a queue triggers: the queue was emptied by it, and its logs show it ran", async ({
  page,
  target,
  call,
}) => {
  const names = { topic: uniq("e2e-tr-ft"), queue: uniq("e2e-tr-fq"), fn: uniq("e2e-tr-fn"), role: uniq("e2e-tr-fr") };
  let url = "";
  let topicArn = "";
  let uuid: string | undefined;
  try {
    // a role that lets the function read the queue and, so that a run can be seen, write logs
    const roleArn = (
      await call("iam", "CreateRole", {
        RoleName: names.role,
        AssumeRolePolicyDocument: JSON.stringify({
          Version: "2012-10-17",
          Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
        }),
      })
    ).Role.Arn as string;
    await call("iam", "PutRolePolicy", {
      RoleName: names.role,
      PolicyName: "sqs-and-logs",
      PolicyDocument: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Effect: "Allow",
            Action: ["sqs:ReceiveMessage", "sqs:DeleteMessage", "sqs:GetQueueAttributes"],
            Resource: "*",
          },
          {
            Effect: "Allow",
            Action: ["logs:CreateLogGroup", "logs:CreateLogStream", "logs:PutLogEvents"],
            Resource: "*",
          },
        ],
      }),
    });
    topicArn = (await call("sns", "CreateTopic", { Name: names.topic })).TopicArn;
    url = (await call("sqs", "CreateQueue", { QueueName: names.queue })).QueueUrl;
    const queueArn = (await call("sqs", "GetQueueAttributes", { QueueUrl: url, AttributeNames: ["QueueArn"] }))
      .Attributes.QueueArn as string;
    await call("sqs", "SetQueueAttributes", {
      QueueUrl: url,
      Attributes: { Policy: policyFor(queueArn, "sns.amazonaws.com", topicArn) },
    });
    await call("sns", "Subscribe", { TopicArn: topicArn, Protocol: "sqs", Endpoint: queueArn });
    await call("lambda", "CreateFunction", {
      FunctionName: names.fn,
      Runtime: "python3.12",
      Role: roleArn,
      Handler: "index.handler",
      Code: {
        ZipFile: {
          $base64: Buffer.from(
            makeZip(
              "index.py",
              'def handler(event, context):\n    print("ran", len(event["Records"]))\n    return 1\n',
            ),
          ).toString("base64"),
        },
      },
    });
    for (let i = 0; i < 60; i++) {
      const c = await call("lambda", "GetFunctionConfiguration", { FunctionName: names.fn });
      if (c.State === "Active" && c.LastUpdateStatus !== "InProgress") break;
      await new Promise((r) => setTimeout(r, 500));
    }
    uuid = (
      await call("lambda", "CreateEventSourceMapping", {
        FunctionName: names.fn,
        EventSourceArn: queueArn,
        BatchSize: 1,
        Enabled: true,
      })
    ).UUID as string;

    await expect
      .poll(async () => (await call("lambda", "GetEventSourceMapping", { UUID: uuid })).State, { timeout: 30_000 })
      .toBe("Enabled");
    await page.goto(`/t/${target.tid}/flow`);
    await page.getByRole("button", { name: "Trace a message" }).click();
    const panel = page.getByRole("region", { name: "Trace a message" });
    await panel.getByLabel("Send to").selectOption({ label: `${names.topic} (SNS topic)` });
    await panel.getByLabel("Wait up to").selectOption("30");
    await panel.getByRole("button", { name: "Send and trace" }).click();
    const result = panel.getByTestId("trace-result");
    const row = (name: string) => result.getByRole("row").filter({ hasText: name });
    // the function ran (its log shows it), so the message went through the queue even if it was not seen there
    await expect(row(names.fn)).toContainText("arrived", { timeout: 45_000 });
    await expect(row(names.queue)).toContainText(/arrived/);
    await expect(panel.getByText(/Arrived at 2 of 2 places/)).toBeVisible();
  } finally {
    if (uuid) await call("lambda", "DeleteEventSourceMapping", { UUID: uuid }).catch(() => {});
    await call("lambda", "DeleteFunction", { FunctionName: names.fn }).catch(() => {});
    if (url) await call("sqs", "DeleteQueue", { QueueUrl: url }).catch(() => {});
    if (topicArn) await call("sns", "DeleteTopic", { TopicArn: topicArn }).catch(() => {});
    await call("iam", "DeleteRolePolicy", { RoleName: names.role, PolicyName: "sqs-and-logs" }).catch(() => {});
    await call("iam", "DeleteRole", { RoleName: names.role }).catch(() => {});
  }
});
