import type { Page } from "@playwright/test";

import { makeZip } from "../../src/features/lambda/zip";
import { deleteTableReliably, expect, test } from "../fixtures";

// Seeds a small, realistic set of resources and photographs the main screens in both themes. The images are
// committed (docs/images) so the guide renders on GitHub; rerun this when the UI changes.
const OUT = "docs/images";
const THEMES = ["light", "dark"] as const;

test("user guide screenshots", async ({ page, target, call }) => {
  const { base } = target;
  const bucket = "demo-assets";
  const table = "demo-orders";
  const queue = "demo-jobs";
  const dlq = "demo-jobs-dlq";
  const topic = "demo-events";
  const fn = "demo-hello";
  const secret = "app/db-password";

  // ---- seed (through the API, so nothing lands in the recorder)
  await call("s3", "CreateBucket", { Bucket: bucket });
  for (const [key, body, type] of [
    ["README.txt", "Static assets for the demo app.\n", "text/plain"],
    ["config.json", JSON.stringify({ env: "dev", features: { search: true } }, null, 2), "application/json"],
    [
      "images/logo.svg",
      '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><circle cx="32" cy="32" r="28" fill="#4f46e5"/></svg>',
      "image/svg+xml",
    ],
    ["images/banner.txt", "banner", "text/plain"],
    ["reports/2026-01.csv", "id,total\n1,19.99\n2,5.00\n", "text/csv"],
  ] as const)
    await call("s3", "PutObject", {
      Bucket: bucket,
      Key: key,
      Body: { $base64: Buffer.from(body).toString("base64") },
      ContentType: type,
    });

  await call("dynamodb", "CreateTable", {
    TableName: table,
    BillingMode: "PAY_PER_REQUEST",
    AttributeDefinitions: [
      { AttributeName: "customer", AttributeType: "S" },
      { AttributeName: "orderedAt", AttributeType: "N" },
      { AttributeName: "status", AttributeType: "S" },
    ],
    KeySchema: [
      { AttributeName: "customer", KeyType: "HASH" },
      { AttributeName: "orderedAt", KeyType: "RANGE" },
    ],
    GlobalSecondaryIndexes: [
      {
        IndexName: "by-status",
        KeySchema: [
          { AttributeName: "status", KeyType: "HASH" },
          { AttributeName: "orderedAt", KeyType: "RANGE" },
        ],
        Projection: { ProjectionType: "ALL" },
      },
    ],
  });
  await expect
    .poll(async () => (await call("dynamodb", "DescribeTable", { TableName: table })).Table.TableStatus, {
      timeout: 30_000,
    })
    .toBe("ACTIVE");
  const customers = ["ada", "grace", "linus"];
  const statuses = ["open", "shipped", "cancelled"];
  await call("dynamodb", "BatchWriteItem", {
    RequestItems: {
      [table]: Array.from({ length: 12 }, (_, i) => ({
        PutRequest: {
          Item: {
            customer: { S: customers[i % 3] },
            orderedAt: { N: String(1760000000 + i * 3600) },
            status: { S: statuses[i % 3] },
            total: { N: String(10 + i * 4.5) },
            items: { L: [{ S: "keyboard" }, { S: "mouse" }] },
          },
        },
      })),
    },
  });

  const dlqUrl = (await call("sqs", "CreateQueue", { QueueName: dlq })).QueueUrl as string;
  const queueUrl = (await call("sqs", "CreateQueue", { QueueName: queue })).QueueUrl as string;
  for (let i = 1; i <= 4; i++)
    await call("sqs", "SendMessage", {
      QueueUrl: queueUrl,
      MessageBody: JSON.stringify({ job: "resize", image: `img-${i}.png` }),
    });
  const dlqArn = (await call("sqs", "GetQueueAttributes", { QueueUrl: dlqUrl, AttributeNames: ["QueueArn"] }))
    .Attributes.QueueArn as string;

  const topicArn = (await call("sns", "CreateTopic", { Name: topic })).TopicArn as string;

  await call("secretsmanager", "CreateSecret", {
    Name: secret,
    SecretString: "s3cr3t-demo-value",
    Description: "Database password for the demo app",
  });

  // a Lambda function, through the UI (it fills in the role and starter code)
  await page.goto(`${base}/lambda`);
  await page.getByRole("button", { name: "Create function" }).first().click();
  await page.getByLabel("Function name").fill(fn);
  await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("row", { name: new RegExp(fn) }).getByText("Active")).toBeVisible({ timeout: 60_000 });
  void makeZip;

  // ---- Kinesis, EventBridge and Step Functions, so their screens and the message flow have something to show
  const stream = "demo-clicks";
  await call("kinesis", "CreateStream", { StreamName: stream, ShardCount: 2 });
  await call("kinesis", "CreateStream", { StreamName: "demo-audit", ShardCount: 1 });
  await expect
    .poll(
      async () =>
        (await call("kinesis", "DescribeStreamSummary", { StreamName: stream })).StreamDescriptionSummary.StreamStatus,
      { timeout: 30_000 },
    )
    .toBe("ACTIVE");
  const clicks = ["/home", "/pricing", "/docs", "/signup", "/home", "/pricing"];
  await call("kinesis", "PutRecords", {
    StreamName: stream,
    Records: clicks.map((page, i) => ({
      PartitionKey: `visitor-${i + 1}`,
      Data: {
        $base64: Buffer.from(JSON.stringify({ page, visitor: i + 1, at: 1760000000 + i * 60 })).toString("base64"),
      },
    })),
  });
  const streamArn = (await call("kinesis", "DescribeStreamSummary", { StreamName: stream })).StreamDescriptionSummary
    .StreamARN as string;
  await call("kinesis", "RegisterStreamConsumer", { StreamARN: streamArn, ConsumerName: "analytics" });

  // a function that reads the stream: its role has to be allowed to
  const trust = (service: string) =>
    JSON.stringify({
      Version: "2012-10-17",
      Statement: [{ Effect: "Allow", Principal: { Service: service }, Action: "sts:AssumeRole" }],
    });
  const fnRole = (
    await call("iam", "CreateRole", {
      RoleName: "demo-reader-role",
      AssumeRolePolicyDocument: trust("lambda.amazonaws.com"),
    })
  ).Role.Arn as string;
  await call("iam", "PutRolePolicy", {
    RoleName: "demo-reader-role",
    PolicyName: "kinesis-read",
    PolicyDocument: JSON.stringify({
      Version: "2012-10-17",
      Statement: [
        {
          Effect: "Allow",
          Action: [
            "kinesis:GetRecords",
            "kinesis:GetShardIterator",
            "kinesis:DescribeStream",
            "kinesis:DescribeStreamSummary",
            "kinesis:ListShards",
            "kinesis:ListStreams",
          ],
          Resource: "*",
        },
      ],
    }),
  });
  await call("lambda", "CreateFunction", {
    FunctionName: "demo-clicks-reader",
    Runtime: "python3.12",
    Role: fnRole,
    Handler: "index.handler",
    Code: {
      ZipFile: {
        $base64: Buffer.from(
          makeZip("index.py", "def handler(event, context):\n    return len(event['Records'])\n"),
        ).toString("base64"),
      },
    },
  });
  await expect
    .poll(
      async () => (await call("lambda", "GetFunctionConfiguration", { FunctionName: "demo-clicks-reader" })).State,
      {
        timeout: 60_000,
      },
    )
    .toBe("Active");
  await call("lambda", "CreateEventSourceMapping", {
    FunctionName: "demo-clicks-reader",
    EventSourceArn: streamArn,
    StartingPosition: "TRIM_HORIZON",
    BatchSize: 5,
  });

  // an event bus whose rule sends orders to the jobs queue, and the topic delivering to a second queue: both allowed
  const jobsArn = (await call("sqs", "GetQueueAttributes", { QueueUrl: queueUrl, AttributeNames: ["QueueArn"] }))
    .Attributes.QueueArn as string;
  await call("eventbridge", "CreateEventBus", { Name: "demo-orders" });
  const ruleArn = (
    await call("eventbridge", "PutRule", {
      Name: "order-placed",
      EventBusName: "demo-orders",
      EventPattern: JSON.stringify({ source: ["demo.shop"], "detail-type": ["order.placed"] }),
      Description: "Every new order goes to the jobs queue",
    })
  ).RuleArn as string;
  await call("eventbridge", "PutTargets", {
    Rule: "order-placed",
    EventBusName: "demo-orders",
    Targets: [{ Id: "jobs", Arn: jobsArn }],
  });
  await call("sqs", "SetQueueAttributes", {
    QueueUrl: queueUrl,
    Attributes: {
      Policy: JSON.stringify({
        Version: "2012-10-17",
        Statement: [
          {
            Sid: "events",
            Effect: "Allow",
            Principal: { Service: "events.amazonaws.com" },
            Action: "sqs:SendMessage",
            Resource: jobsArn,
            Condition: { ArnEquals: { "aws:SourceArn": ruleArn } },
          },
          {
            Sid: "events-topic",
            Effect: "Allow",
            Principal: { Service: "sns.amazonaws.com" },
            Action: "sqs:SendMessage",
            Resource: jobsArn,
            Condition: { ArnEquals: { "aws:SourceArn": topicArn } },
          },
        ],
      }),
    },
  });
  await call("sns", "Subscribe", { TopicArn: topicArn, Protocol: "sqs", Endpoint: jobsArn });
  await call("sns", "Subscribe", { TopicArn: topicArn, Protocol: "sqs", Endpoint: dlqArn });

  // a state machine: choose by amount, queue the order, finish
  const sfnRole = (
    await call("iam", "CreateRole", {
      RoleName: "demo-orders-flow-role",
      AssumeRolePolicyDocument: trust("states.amazonaws.com"),
    })
  ).Role.Arn as string;
  await call("iam", "PutRolePolicy", {
    RoleName: "demo-orders-flow-role",
    PolicyName: "task-integrations",
    PolicyDocument: JSON.stringify({
      Version: "2012-10-17",
      Statement: [{ Effect: "Allow", Action: ["sqs:SendMessage"], Resource: "*" }],
    }),
  });
  const machine = "demo-order-flow";
  const machineArn = (
    await call("sfn", "CreateStateMachine", {
      name: machine,
      roleArn: sfnRole,
      definition: JSON.stringify({
        Comment: "Take an order, route it by amount, and queue it",
        StartAt: "ValidateOrder",
        States: {
          ValidateOrder: { Type: "Pass", Result: { checked: true }, ResultPath: "$.validation", Next: "Route" },
          Route: {
            Type: "Choice",
            Choices: [{ Variable: "$.amount", NumericGreaterThanEquals: 1000, Next: "Priority" }],
            Default: "Standard",
          },
          Priority: { Type: "Pass", Result: "priority", ResultPath: "$.lane", Next: "QueueOrder" },
          Standard: { Type: "Pass", Result: "standard", ResultPath: "$.lane", Next: "QueueOrder" },
          QueueOrder: {
            Type: "Task",
            Resource: "arn:aws:states:::sqs:sendMessage",
            Parameters: { QueueUrl: queueUrl, "MessageBody.$": "$.orderId" },
            ResultSelector: { "messageId.$": "$.MessageId" },
            ResultPath: "$.queued",
            Next: "Done",
          },
          Done: { Type: "Succeed" },
        },
      }),
    })
  ).stateMachineArn as string;
  await call("sfn", "StartExecution", {
    stateMachineArn: machineArn,
    input: JSON.stringify({ orderId: "o-1001", amount: 250 }),
  });
  await expect
    .poll(async () => (await call("sfn", "ListExecutions", { stateMachineArn: machineArn })).executions[0]?.status, {
      timeout: 30_000,
    })
    .toBe("SUCCEEDED");
  const execution = (await call("sfn", "ListExecutions", { stateMachineArn: machineArn })).executions[0].name as string;

  const shot = async (p: Page, name: string, theme: (typeof THEMES)[number]) =>
    p.screenshot({ path: `${OUT}/${name}${theme === "dark" ? "-dark" : ""}.png` });
  // the pages that are taller than the usual window are photographed in a taller one
  const tall = async (p: Page, on: boolean) => p.setViewportSize({ width: 1280, height: on ? 1250 : 760 });
  const top = (p: Page) =>
    p.evaluate(() => document.querySelectorAll("*").forEach((e) => ((e as HTMLElement).scrollTop = 0)));
  const settle = async (p: Page) => {
    await p.waitForLoadState("networkidle");
    await p.waitForTimeout(400);
  };

  // ---- Logs, SSM, IAM and KMS: a log group with a few lines, some parameters, a user and a key
  const logGroup = "/demo/api";
  await call("logs", "CreateLogGroup", { logGroupName: logGroup });
  await call("logs", "PutRetentionPolicy", { logGroupName: logGroup, retentionInDays: 14 });
  await call("logs", "CreateLogGroup", { logGroupName: "/demo/worker" });
  await call("logs", "CreateLogStream", { logGroupName: logGroup, logStreamName: "api-1" });
  const nowMs = Date.now();
  await call("logs", "PutLogEvents", {
    logGroupName: logGroup,
    logStreamName: "api-1",
    logEvents: [
      { level: "INFO", msg: "server listening", port: 8080 },
      { level: "INFO", msg: "GET /orders", status: 200, ms: 12 },
      { level: "WARN", msg: "slow query", table: "demo-orders", ms: 840 },
      { level: "INFO", msg: "POST /orders", status: 201, ms: 31 },
      { level: "ERROR", msg: "payment failed", order: "o-1002", reason: "card declined" },
      { level: "INFO", msg: "GET /orders/o-1002", status: 200, ms: 9 },
    ].map((e, i) => ({ timestamp: nowMs - (6 - i) * 20_000, message: JSON.stringify(e) })),
  });

  const paramRoot = "/demo/app";
  await call("ssm", "PutParameter", {
    Name: `${paramRoot}/db-host`,
    Type: "String",
    Value: "db.internal",
    Description: "Primary database host",
  });
  await call("ssm", "PutParameter", { Name: `${paramRoot}/regions`, Type: "StringList", Value: "us-east-1,eu-west-1" });
  await call("ssm", "PutParameter", {
    Name: `${paramRoot}/api-key`,
    Type: "SecureString",
    Value: "demo-api-key-0000",
    Description: "Key for the payments API",
  });
  await call("ssm", "PutParameter", {
    Name: `${paramRoot}/db-host`,
    Type: "String",
    Value: "db2.internal",
    Overwrite: true,
  });
  await call("ssm", "PutParameter", { Name: "/demo/flags/new-checkout", Type: "String", Value: "on" });

  await call("iam", "CreateUser", { UserName: "demo-ci" });
  await call("iam", "CreateGroup", { GroupName: "demo-developers" });
  await call("iam", "AddUserToGroup", { GroupName: "demo-developers", UserName: "demo-ci" });

  const keyAlias = "alias/demo-app";
  const keyId = (await call("kms", "CreateKey", { Description: "Encrypts the demo app's data" })).KeyMetadata
    .KeyId as string;
  await call("kms", "CreateAlias", { AliasName: keyAlias, TargetKeyId: keyId });
  await call("kms", "CreateKey", {
    Description: "Signs release manifests",
    KeySpec: "ECC_NIST_P256",
    KeyUsage: "SIGN_VERIFY",
  });

  // ---- the recorder: do two real actions in the UI so the drawer has something to show
  await page.goto(`${base}/sqs`);
  await settle(page); // a click before the page has hydrated can be lost
  await page.getByRole("button", { name: "Create queue" }).first().click();
  await page.getByLabel("Queue name").fill("demo-emails");
  await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("link", { name: "demo-emails" })).toBeVisible();
  await page.goto(`${base}/sns`);
  await settle(page);
  await page.getByRole("button", { name: "Create topic" }).first().click();
  await page.getByLabel("Topic name").fill("demo-alerts");
  await page.getByRole("dialog").getByRole("button", { name: "Create" }).click();
  await expect(page.getByRole("link", { name: "demo-alerts" })).toBeVisible();

  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });

    await page.goto(`/`);
    await settle(page);
    await shot(page, "targets", theme);

    await page.goto(base);
    await settle(page);
    await page.waitForTimeout(3000); // the service probes finish a moment after the page loads
    await shot(page, "overview", theme);

    await page.goto(`${base}/s3`);
    await settle(page);
    await shot(page, "s3-buckets", theme);
    await page.goto(`${base}/s3/${bucket}`);
    await settle(page);
    await shot(page, "s3-objects", theme);

    await page.goto(`${base}/dynamodb`);
    await settle(page);
    await shot(page, "dynamodb-tables", theme);
    await page.goto(`${base}/dynamodb/${table}`);
    await settle(page);
    await shot(page, "dynamodb-items", theme);
    await page.getByLabel("Mode").selectOption("query");
    await page.getByLabel("Partition key value").fill("ada");
    await page.getByRole("button", { name: /Add filter/ }).click();
    await page.getByLabel("Filter 1 attribute").fill("status");
    await page.getByLabel("Filter 1 value").fill("open");
    await page.getByRole("button", { name: /Show request/ }).click();
    await page.getByRole("button", { name: /Run/ }).click();
    await settle(page);
    await shot(page, "dynamodb-query", theme);

    await page.goto(`${base}/sqs`);
    await settle(page);
    await shot(page, "sqs-queues", theme);
    await page.goto(`${base}/sqs/${queue}`);
    await settle(page);
    await shot(page, "sqs-queue", theme);

    await page.goto(`${base}/lambda`);
    await settle(page);
    await shot(page, "lambda-functions", theme);
    await page.goto(`${base}/lambda/${fn}`);
    await expect(page.getByTestId("fn-state")).toHaveText("Active", { timeout: 45_000 });
    await settle(page);
    await shot(page, "lambda-function", theme);

    await page.goto(`${base}/sns`);
    await settle(page);
    await shot(page, "sns-topics", theme);
    await page.goto(`${base}/sns/${topic}`);
    await settle(page);
    await shot(page, "sns-topic", theme);

    await page.goto(`${base}/secrets`);
    await settle(page);
    await shot(page, "secrets", theme);
    await page.getByRole("link", { name: secret }).click();
    await settle(page);
    await shot(page, "secret-detail", theme);

    await page.goto(`${base}/s/ssm`);
    await settle(page);
    await shot(page, "operations", theme);
    await page.goto(`${base}/s/sqs/CreateQueue`);
    await settle(page);
    await shot(page, "operation-form", theme);

    // EventBridge
    await page.goto(`${base}/eventbridge`);
    await settle(page);
    await shot(page, "eventbridge-buses", theme);
    await page.goto(`${base}/eventbridge/demo-orders/order-placed`);
    await expect(page.getByText("delivers", { exact: true })).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await shot(page, "eventbridge-rule", theme);

    // Kinesis
    await page.goto(`${base}/kinesis`);
    await settle(page);
    await shot(page, "kinesis-streams", theme);
    await page.goto(`${base}/kinesis/${stream}`);
    await page.getByLabel("Shard", { exact: true }).selectOption("shardId-000000000000");
    // the stream's function reads the same shard, so a read can be refused as too frequent: press Read again
    await expect(async () => {
      await page.getByRole("button", { name: "Read", exact: true }).click();
      await expect(page.getByTestId("records")).toBeVisible({ timeout: 5_000 });
    }).toPass({ timeout: 30_000 });
    await settle(page);
    // the read section is the picture: scroll it to the top of the page
    await page.getByRole("region", { name: "Read records" }).evaluate((e) => e.scrollIntoView({ block: "start" }));
    await page.waitForTimeout(300);
    await shot(page, "kinesis-records", theme);
    await page.getByRole("tab", { name: /^Shards/ }).click();
    await settle(page);
    await top(page);
    await shot(page, "kinesis-shards", theme);
    await page.getByRole("tab", { name: /^Consumers/ }).click();
    await expect(page.getByRole("cell", { name: "analytics", exact: true })).toBeVisible();
    await settle(page);
    await top(page);
    await shot(page, "kinesis-consumers", theme);

    // Step Functions
    await page.goto(`${base}/sfn`);
    await settle(page);
    await shot(page, "sfn-machines", theme);
    await tall(page, true);
    await page.goto(`${base}/sfn-designer/${machine}`);
    await expect(page.getByRole("button", { name: /QueueOrder/ }).first()).toBeVisible();
    await page
      .getByRole("button", { name: /QueueOrder/ })
      .first()
      .click();
    await settle(page);
    await shot(page, "sfn-designer", theme);
    await page.goto(`${base}/sfn/${machine}/${execution}`);
    await expect(page.getByText("SUCCEEDED").first()).toBeVisible();
    await settle(page);
    await shot(page, "sfn-execution", theme);
    await tall(page, false);

    // message flow
    await tall(page, true);
    await page.goto(`${base}/flow`);
    await expect(page.getByTestId("flow-table")).toBeVisible({ timeout: 60_000 });
    await settle(page);
    await shot(page, "flow", theme);
    // a trace: a message to the topic arrives at the queue that allows it and is blocked at the one that does not
    await page.getByRole("button", { name: "Trace a message" }).click();
    const tracePanel = page.getByRole("region", { name: "Trace a message" });
    await tracePanel.getByLabel("Send to").selectOption({ label: "demo-events (SNS topic)" });
    await tracePanel.getByLabel("Wait up to").selectOption("5");
    await tracePanel.getByLabel("Message").fill('{"order": "o-1002", "amount": 250}');
    await tracePanel.getByRole("button", { name: "Send and trace" }).click();
    await expect(tracePanel.getByText(/Arrived at 1 of 2 places/)).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await tracePanel.scrollIntoViewIfNeeded();
    await shot(page, "flow-trace", theme);
    await page.getByRole("button", { name: "Trace a message" }).click();
    await tall(page, false);

    // CloudWatch Logs
    await page.goto(`${base}/logs`);
    await expect(page.getByRole("link", { name: logGroup, exact: true })).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await shot(page, "logs-groups", theme);
    await page.goto(`${base}/logs/detail?name=${encodeURIComponent(logGroup)}`);
    await expect(page.getByTestId("log-event").filter({ hasText: "payment failed" })).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await shot(page, "logs-events", theme);

    // SSM Parameter Store
    await page.goto(`${base}/ssm`);
    await page.getByRole("link", { name: "demo/", exact: true }).click();
    await page.getByRole("link", { name: "app/", exact: true }).click();
    await expect(page.getByRole("link", { name: "db-host", exact: true })).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await shot(page, "ssm-parameters", theme);
    await page.goto(`${base}/ssm/detail?name=${encodeURIComponent(`${paramRoot}/db-host`)}`);
    await expect(page.getByTestId("parameter-value")).toHaveText("db2.internal");
    await settle(page);
    await shot(page, "ssm-parameter", theme);

    // IAM
    await page.goto(`${base}/iam?tab=roles`);
    await expect(page.getByRole("link", { name: "demo-reader-role", exact: true })).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await shot(page, "iam-roles", theme);
    await page.goto(`${base}/iam/detail?kind=role&name=demo-reader-role`);
    await expect(page.getByRole("heading", { name: "demo-reader-role" })).toBeVisible({ timeout: 30_000 });
    await expect(page.getByText("kinesis-read").first()).toBeVisible();
    await settle(page);
    await shot(page, "iam-role", theme);

    // KMS
    await page.goto(`${base}/kms`);
    await expect(page.getByText("demo-app").first()).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await shot(page, "kms-keys", theme);
    await page.goto(`${base}/kms/detail?id=${keyId}`);
    await expect(page.getByRole("heading", { name: "demo-app" })).toBeVisible({ timeout: 30_000 });
    await settle(page);
    await shot(page, "kms-key", theme);

    // command palette
    await page.goto(`${base}/s3`);
    await settle(page);
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox", { name: "Search" }).fill("demo");
    await page.waitForTimeout(800);
    await shot(page, "palette", theme);
    await page.keyboard.press("Escape");

    // recorder
    await page.goto(`${base}/sns`);
    await settle(page);
    await page.getByRole("button", { name: /Steps/ }).click();
    await shot(page, "recorder", theme);
    await page.getByRole("button", { name: "Save as fixture" }).click();
    await page.getByPlaceholder("Fixture name").fill("demo-setup");
    await shot(page, "recorder-save", theme);
    await page.keyboard.press("Escape");
    await expect(page.getByRole("dialog")).toHaveCount(0);

    // restart banner: the status endpoint is faked, because a real restart would wipe the emulator
    await page.route(/\/api\/targets\/[^/]+\/status$/, (route) =>
      route.fulfill({
        json: {
          canDetect: true,
          restartedAt: new Date(Date.now() - 20_000).toISOString(),
          bannerVisible: true,
          baseline: { id: "x", name: "demo-setup" },
          autoReplay: false,
          lastRun: null,
        },
      }),
    );
    await page.goto(base);
    await expect(page.getByTestId("restart-banner")).toBeVisible();
    await page.waitForTimeout(3000);
    await shot(page, "restart-banner", theme);
    await page.unroute(/\/api\/targets\/[^/]+\/status$/);
  }

  // fixtures and activity are only meaningful once a fixture exists (saved in the recorder step above, light theme)
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(`${base}/sns`);
  await page
    .getByRole("button", { name: /Steps/ })
    .click()
    .catch(() => {});
  await page.getByRole("button", { name: "Save as fixture" }).click();
  await page.getByPlaceholder("Fixture name").fill("demo-setup");
  await page.getByRole("dialog").getByRole("button", { name: "Save" }).click();
  await expect(
    page
      .locator("[data-sonner-toast]")
      .filter({ hasText: /Saved fixture/ })
      .first(),
  ).toBeVisible();
  for (const theme of THEMES) {
    await page.emulateMedia({ colorScheme: theme });
    await page.goto(`/fixtures`);
    await settle(page);
    await shot(page, "fixtures", theme);
    await page.getByRole("link", { name: "demo-setup" }).click();
    await settle(page);
    await shot(page, "fixture-editor", theme);
    await page.goto(`/activity`);
    await settle(page);
    await shot(page, "activity", theme);
  }

  // leave the stack tidy in case someone runs this against a live one
  await deleteTableReliably(call, table);
});
