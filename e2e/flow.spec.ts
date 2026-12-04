import AxeBuilder from "@axe-core/playwright";

import { makeZip } from "../src/features/lambda/zip";
import { expect, test, uniq } from "./fixtures";

test("the message flow shows who delivers to whom, what is missing a permission and dead-letter queues", async ({
  page,
  target,
  call,
}) => {
  const names = {
    topic: uniq("e2e-flow-t"),
    ok: uniq("e2e-flow-ok"),
    blocked: uniq("e2e-flow-no"),
    dlq: uniq("e2e-flow-dlq"),
    lonely: uniq("e2e-flow-solo"),
  };
  const urls: Record<string, string> = {};
  let topicArn = "";
  try {
    const arns: Record<string, string> = {};
    for (const key of ["dlq", "blocked", "lonely"] as const) {
      urls[key] = (await call("sqs", "CreateQueue", { QueueName: names[key] })).QueueUrl;
    }
    topicArn = (await call("sns", "CreateTopic", { Name: names.topic })).TopicArn;
    for (const key of ["dlq", "blocked", "lonely"] as const)
      arns[key] = (
        await call("sqs", "GetQueueAttributes", { QueueUrl: urls[key], AttributeNames: ["QueueArn"] })
      ).Attributes.QueueArn;
    // the queue that delivers: its policy lets the topic send, and failed messages go to the dead-letter queue
    urls.ok = (
      await call("sqs", "CreateQueue", {
        QueueName: names.ok,
        Attributes: { RedrivePolicy: JSON.stringify({ deadLetterTargetArn: arns.dlq, maxReceiveCount: 3 }) },
      })
    ).QueueUrl;
    arns.ok = (
      await call("sqs", "GetQueueAttributes", { QueueUrl: urls.ok, AttributeNames: ["QueueArn"] })
    ).Attributes.QueueArn;
    await call("sqs", "SetQueueAttributes", {
      QueueUrl: urls.ok,
      Attributes: {
        Policy: JSON.stringify({
          Version: "2012-10-17",
          Statement: [
            {
              Effect: "Allow",
              Principal: { Service: "sns.amazonaws.com" },
              Action: "sqs:SendMessage",
              Resource: arns.ok,
              Condition: { ArnEquals: { "aws:SourceArn": topicArn } },
            },
          ],
        }),
      },
    });
    await call("sns", "Subscribe", { TopicArn: topicArn, Protocol: "sqs", Endpoint: arns.ok });
    await call("sns", "Subscribe", { TopicArn: topicArn, Protocol: "sqs", Endpoint: arns.blocked });

    await page.goto(`/t/${target.tid}/flow`);
    // each group of connected resources is a card of its own
    const card = page.getByTestId("flow-card").filter({ hasText: names.topic });
    await expect(card).toHaveCount(1);
    const row = (from: string, to: string) =>
      page.getByTestId("flow-table").getByRole("row").filter({ hasText: from }).filter({ hasText: to });
    await expect(row(names.topic, names.ok)).toContainText("delivers");
    await expect(row(names.topic, names.blocked)).toContainText("needs permission");
    await expect(row(names.ok, names.dlq)).toContainText("dead letters");
    // a queue with no connection is listed apart, not drawn
    await expect(page.getByRole("region", { name: "Not connected" })).toContainText(names.lonely);
    await expect(page.getByTestId("flow-card").filter({ hasText: names.lonely })).toHaveCount(0);
    // coloured lines and labels on a drawn diagram stay readable in both themes
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const found = (
        await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()
      ).violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
      expect(found, scheme).toEqual([]);
    }
    // the diagram shows the connections too, and its boxes are links to the resources
    await expect(card.getByTestId("flow-diagram")).toContainText("needs permission");
    await page
      .getByTestId("flow-card")
      .filter({ hasText: names.topic })
      .getByTestId("flow-diagram")
      .getByRole("link", { name: new RegExp(`^SQS queue\\s*${names.ok}`) })
      .click();
    await expect(page).toHaveURL(new RegExp(`/sqs/${names.ok}$`));

    // the search narrows to the flow of one resource; "only connections with a problem" lists just the blocked one
    await page.goto(`/t/${target.tid}/flow`);
    await page.getByRole("searchbox", { name: "Search the flow" }).fill(names.ok);
    await expect(page.getByTestId("flow-card")).toHaveCount(1);
    await expect(page.getByTestId("flow-card")).toContainText(names.topic);
    await page.getByRole("searchbox", { name: "Search the flow" }).fill("");
    await page.getByTestId("flow-problems-only").check();
    await expect(page.getByTestId("flow-card").filter({ hasText: names.topic })).toHaveCount(1);
    await expect(row(names.topic, names.blocked)).toContainText("needs permission");
    await expect(row(names.topic, names.ok)).toHaveCount(0);

    // the palette finds the page
    await page.keyboard.press("ControlOrMeta+k");
    await page.getByRole("combobox").fill("message flow");
    await expect(page.getByRole("option", { name: /Message flow/ })).toBeVisible();
  } finally {
    for (const url of Object.values(urls)) await call("sqs", "DeleteQueue", { QueueUrl: url }).catch(() => {});
    if (topicArn) await call("sns", "DeleteTopic", { TopicArn: topicArn }).catch(() => {});
  }
});

test("the message flow draws a bus's rules to their targets, named after the rule, with what each target needs", async ({
  page,
  target,
  call,
}) => {
  const names = {
    bus: uniq("e2e-flow-bus"),
    allowed: uniq("e2e-flow-yes"),
    blocked: uniq("e2e-flow-blk"),
    live: uniq("e2e-flow-r1"),
    off: uniq("e2e-flow-r2"),
  };
  const urls: Record<string, string> = {};
  const targets: Record<string, string[]> = { [names.live]: [], [names.off]: [] };
  let busCreated = false;
  try {
    const arn: Record<string, string> = {};
    for (const key of ["allowed", "blocked"] as const) {
      urls[key] = (await call("sqs", "CreateQueue", { QueueName: names[key] })).QueueUrl;
      arn[key] = (
        await call("sqs", "GetQueueAttributes", { QueueUrl: urls[key], AttributeNames: ["QueueArn"] })
      ).Attributes.QueueArn;
    }
    await call("eventbridge", "CreateEventBus", { Name: names.bus });
    busCreated = true;
    const pattern = JSON.stringify({ source: ["e2e.flow"] });
    const ruleArn: Record<string, string> = {};
    for (const [rule, state] of [
      [names.live, "ENABLED"],
      [names.off, "DISABLED"],
    ] as const)
      ruleArn[rule] = (
        await call("eventbridge", "PutRule", {
          Name: rule,
          EventBusName: names.bus,
          EventPattern: pattern,
          State: state,
        })
      ).RuleArn;
    const put = async (rule: string, id: string, queue: "allowed" | "blocked") => {
      await call("eventbridge", "PutTargets", {
        Rule: rule,
        EventBusName: names.bus,
        Targets: [{ Id: id, Arn: arn[queue] }],
      });
      targets[rule]!.push(id);
    };
    await put(names.live, "a", "allowed");
    await put(names.live, "b", "blocked");
    await put(names.off, "c", "blocked");
    // only the first queue lets the live rule in
    await call("sqs", "SetQueueAttributes", {
      QueueUrl: urls.allowed,
      Attributes: {
        Policy: JSON.stringify({
          Version: "2012-10-17",
          Statement: [
            {
              Effect: "Allow",
              Principal: { Service: "events.amazonaws.com" },
              Action: "sqs:SendMessage",
              Resource: arn.allowed,
              Condition: { ArnEquals: { "aws:SourceArn": ruleArn[names.live] } },
            },
          ],
        }),
      },
    });

    await page.goto(`/t/${target.tid}/flow`);
    const row = (to: string, what: string) =>
      page
        .getByTestId("flow-table")
        .getByRole("row")
        .filter({ hasText: names.bus })
        .filter({ hasText: to })
        .filter({ hasText: what });
    await expect(row(names.allowed, `${names.live}: delivers`)).toBeVisible();
    await expect(row(names.blocked, `${names.live}: needs permission`)).toBeVisible();
    // a rule that is switched off says so
    await expect(row(names.blocked, `${names.off} (disabled): needs permission`)).toBeVisible();
    // the diagram carries the rule's name too
    await expect(
      page
        .getByTestId("flow-card")
        .filter({ hasText: names.bus })
        .getByTestId("flow-diagram")
        .locator("text")
        .filter({ hasText: names.live.slice(0, 12) })
        .first(),
    ).toBeVisible();

    // a rule's line links to the rule, and the bus box to the bus
    await row(names.allowed, "delivers")
      .getByRole("link", { name: `${names.live}: delivers` })
      .click();
    await expect(page).toHaveURL(new RegExp(`/eventbridge/${names.bus}/${names.live}$`));
    await page.goBack();
    await page
      .getByTestId("flow-card")
      .filter({ hasText: names.bus })
      .getByTestId("flow-diagram")
      .getByRole("link", { name: new RegExp(`^Event bus\\s*${names.bus}`) })
      .click();
    await expect(page).toHaveURL(new RegExp(`/eventbridge/${names.bus}$`));

    // readable in both themes (the diagram now has rule labels and a bus box)
    await page.goto(`/t/${target.tid}/flow`);
    await expect(page.getByTestId("flow-card").filter({ hasText: names.bus })).toBeVisible();
    for (const scheme of ["light", "dark"] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      const found = (
        await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"]).analyze()
      ).violations
        .filter((v) => v.impact === "serious" || v.impact === "critical")
        .map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(" ")).join(" | ")}`);
      expect(found, scheme).toEqual([]);
    }
  } finally {
    for (const [rule, ids] of Object.entries(targets)) {
      if (ids.length)
        await call("eventbridge", "RemoveTargets", { Rule: rule, EventBusName: names.bus, Ids: ids }).catch(() => {});
      await call("eventbridge", "DeleteRule", { Name: rule, EventBusName: names.bus }).catch(() => {});
    }
    if (busCreated) await call("eventbridge", "DeleteEventBus", { Name: names.bus }).catch(() => {});
    for (const url of Object.values(urls)) await call("sqs", "DeleteQueue", { QueueUrl: url }).catch(() => {});
  }
});

test("the message flow draws a state machine's tasks to what they call, and says when its role cannot be assumed", async ({
  page,
  target,
  call,
}) => {
  const names = {
    queue: uniq("e2e-flow-sq"),
    bad: uniq("e2e-flow-badm"),
    good: uniq("e2e-flow-goodm"),
    badRole: uniq("e2e-flow-badr"),
    goodRole: uniq("e2e-flow-goodr"),
  };
  const trust = (service: string) =>
    JSON.stringify({
      Version: "2012-10-17",
      Statement: [{ Effect: "Allow", Principal: { Service: service }, Action: "sts:AssumeRole" }],
    });
  let queueUrl = "";
  const machines: string[] = [];
  try {
    queueUrl = (await call("sqs", "CreateQueue", { QueueName: names.queue })).QueueUrl;
    const badRole = (
      await call("iam", "CreateRole", {
        RoleName: names.badRole,
        AssumeRolePolicyDocument: trust("lambda.amazonaws.com"),
      })
    ).Role.Arn;
    const goodRole = (
      await call("iam", "CreateRole", {
        RoleName: names.goodRole,
        AssumeRolePolicyDocument: trust("states.amazonaws.com"),
      })
    ).Role.Arn;
    const definition = JSON.stringify({
      StartAt: "Enqueue",
      States: {
        Enqueue: {
          Type: "Task",
          Resource: "arn:aws:states:::sqs:sendMessage",
          Parameters: { QueueUrl: queueUrl, MessageBody: "x" },
          End: true,
        },
      },
    });
    for (const [name, roleArn] of [
      [names.bad, badRole],
      [names.good, goodRole],
    ] as const) {
      await call("sfn", "CreateStateMachine", { name, definition, roleArn });
      machines.push(name);
    }

    await page.goto(`/t/${target.tid}/flow`);
    const row = (machine: string) =>
      page.getByTestId("flow-table").getByRole("row").filter({ hasText: machine }).filter({ hasText: names.queue });
    // a role that Step Functions cannot assume: a problem; one that it can: nothing is claimed about the permissions
    await expect(row(names.bad)).toContainText("Enqueue: needs permission");
    await expect(row(names.good)).toContainText("Enqueue: not checked");
    // the machine is a box of its own, and its line links to its page
    await expect(
      page.getByTestId("flow-card").filter({ hasText: names.bad }).getByTestId("flow-diagram"),
    ).toContainText("Enqueue");
    await row(names.bad).getByRole("link", { name: "Enqueue: needs permission" }).click();
    await expect(page).toHaveURL(new RegExp(`/sfn/${names.bad}$`));
  } finally {
    for (const name of machines) {
      const arn = (await call("sfn", "ListStateMachines", {}).catch(() => ({ stateMachines: [] }))).stateMachines?.find(
        (m: { name: string }) => m.name === name,
      )?.stateMachineArn;
      if (arn) await call("sfn", "DeleteStateMachine", { stateMachineArn: arn }).catch(() => {});
    }
    for (const r of [names.badRole, names.goodRole]) await call("iam", "DeleteRole", { RoleName: r }).catch(() => {});
    if (queueUrl) await call("sqs", "DeleteQueue", { QueueUrl: queueUrl }).catch(() => {});
  }
});

test("the message flow draws a Kinesis stream and the function that reads it, and lists an unread stream apart", async ({
  page,
  target,
  call,
}) => {
  const stream = uniq("e2e-flow-k");
  const idle = uniq("e2e-flow-idle");
  const fn = uniq("e2e-flow-fn");
  const role = uniq("e2e-flow-role");
  let uuid: string | undefined;
  try {
    // the emulator checks that the function's role may read the stream
    const roleArn = (
      await call("iam", "CreateRole", {
        RoleName: role,
        AssumeRolePolicyDocument: JSON.stringify({
          Version: "2012-10-17",
          Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" }, Action: "sts:AssumeRole" }],
        }),
      })
    ).Role.Arn as string;
    await call("iam", "PutRolePolicy", {
      RoleName: role,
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
      FunctionName: fn,
      Runtime: "python3.12",
      Role: roleArn,
      Handler: "index.handler",
      Code: {
        ZipFile: { $base64: Buffer.from(makeZip("index.py", "def handler(e, c):\n    return 1\n")).toString("base64") },
      },
    });
    for (let i = 0; i < 60; i++) {
      const c = await call("lambda", "GetFunctionConfiguration", { FunctionName: fn });
      if (c.State === "Active" && c.LastUpdateStatus !== "InProgress") break;
      await new Promise((r) => setTimeout(r, 500));
    }
    await call("kinesis", "CreateStream", { StreamName: stream, ShardCount: 1 });
    await call("kinesis", "CreateStream", { StreamName: idle, ShardCount: 1 });
    const arn = (await call("kinesis", "DescribeStreamSummary", { StreamName: stream })).StreamDescriptionSummary
      .StreamARN as string;
    uuid = (
      await call("lambda", "CreateEventSourceMapping", {
        FunctionName: fn,
        EventSourceArn: arn,
        StartingPosition: "TRIM_HORIZON",
        BatchSize: 5,
      })
    ).UUID as string;

    await page.goto(`/t/${target.tid}/flow`);
    const row = page.getByTestId("flow-table").getByRole("row").filter({ hasText: stream }).filter({ hasText: fn });
    await expect(row).toContainText("triggers");
    await expect(page.getByTestId("flow-card").filter({ hasText: stream })).toHaveCount(1);
    await expect(page.getByRole("link", { name: new RegExp(`Kinesis stream\\s*${stream}`) }).first()).toHaveAttribute(
      "href",
      `/t/${target.tid}/kinesis/${stream}`,
    );
    // a stream nothing reads is listed apart, not drawn
    await expect(page.getByRole("region", { name: "Not connected" })).toContainText(idle);
    await expect(page.getByTestId("flow-card").filter({ hasText: idle })).toHaveCount(0);
  } finally {
    if (uuid) await call("lambda", "DeleteEventSourceMapping", { UUID: uuid }).catch(() => {});
    await call("lambda", "DeleteFunction", { FunctionName: fn }).catch(() => {});
    await new Promise((r) => setTimeout(r, 2000));
    for (const n of [stream, idle]) await call("kinesis", "DeleteStream", { StreamName: n }).catch(() => {});
    await call("iam", "DeleteRolePolicy", { RoleName: role, PolicyName: "kinesis-read" }).catch(() => {});
    await call("iam", "DeleteRole", { RoleName: role }).catch(() => {});
  }
});
