import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import { callInfo, mockFetch, opFail, opOk, renderApp } from "../../../tests/support/render";
import { FlowView } from "./flow-view";
import { summaryText } from "./trace-panel";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/t/t1/flow" }));
afterEach(() => vi.unstubAllGlobals());

const Q = (n: string) => `arn:aws:sqs:us-east-1:000000000000:${n}`;
const T = "arn:aws:sns:us-east-1:000000000000:orders";
const allow = (queue: string) =>
  JSON.stringify({
    Statement: [
      {
        Effect: "Allow",
        Principal: { Service: "sns.amazonaws.com" },
        Action: "sqs:SendMessage",
        Resource: queue,
        Condition: { ArnEquals: { "aws:SourceArn": T } },
      },
    ],
  });

// A topic with two queues: billing allows it, audit does not. `world.published` is when the message has been sent.
function world(over: { send?: Response; billingCount?: () => number } = {}) {
  const w = { published: false, sentMessage: "", envelope: "" };
  const fetch = mockFetch([
    ["/sqs/ListQueues", opOk({ QueueUrls: ["http://e/0/billing", "http://e/0/audit"] })],
    [
      "/sqs/GetQueueAttributes",
      (_u: string, init?: RequestInit) => {
        const { QueueUrl } = JSON.parse(init?.body as string) as { QueueUrl: string };
        const name = QueueUrl.split("/").pop()!;
        return opOk({
          Attributes: {
            QueueArn: Q(name),
            ApproximateNumberOfMessages: String(name === "billing" && w.published ? 1 : 0),
            ...(name === "billing" ? { Policy: allow(Q("billing")) } : {}),
          },
        });
      },
    ],
    ["/sqs/ReceiveMessage", () => opOk({ Messages: w.published ? [{ Body: w.envelope }] : [] })],
    [
      "/sns/Publish",
      (_u: string, init?: RequestInit) => {
        w.published = true;
        const sent = JSON.parse(init?.body as string) as { Message: string; MessageAttributes: unknown };
        w.sentMessage = sent.Message;
        w.envelope = JSON.stringify({ Message: sent.Message, MessageAttributes: sent.MessageAttributes });
        return over.send ?? opOk({ MessageId: "m1" });
      },
    ],
    ["/lambda/ListFunctions", opOk({ Functions: [] })],
    ["/lambda/ListEventSourceMappings", opOk({ EventSourceMappings: [] })],
    ["/kinesis/ListStreams", opOk({ StreamSummaries: [] })],
    ["/sfn/ListStateMachines", opOk({ stateMachines: [] })],
    ["/eventbridge/ListEventBuses", opOk({ EventBuses: [] })],
    ["/sns/ListTopics", opOk({ Topics: [{ TopicArn: T }] })],
    [
      "/sns/ListSubscriptionsByTopic",
      opOk({
        Subscriptions: [
          { SubscriptionArn: "s1", Protocol: "sqs", Endpoint: Q("billing") },
          { SubscriptionArn: "s2", Protocol: "sqs", Endpoint: Q("audit") },
        ],
      }),
    ],
  ]);
  return { w, fetch };
}
const posted = (fetch: ReturnType<typeof world>["fetch"], part: string) =>
  fetch.mock.calls.map((_, i) => callInfo(fetch, i)).filter((c) => c.method === "POST" && c.url.includes(part));

const open = async () => {
  renderApp(<FlowView />);
  await screen.findByTestId("flow-table");
  await userEvent.click(screen.getByRole("button", { name: "Trace a message" }));
  return screen.getByRole("region", { name: "Trace a message" });
};

describe("an event bus", () => {
  const BUS = "arn:aws:events:us-east-1:000000000000:event-bus/shop";
  const RULE = "arn:aws:events:us-east-1:000000000000:rule/shop/order-placed";
  function busWorld() {
    const fetch = mockFetch([
      ["/sqs/ListQueues", opOk({ QueueUrls: ["http://e/0/jobs"] })],
      ["/sqs/GetQueueAttributes", opOk({ Attributes: { QueueArn: Q("jobs") } })],
      ["/lambda/ListFunctions", opOk({ Functions: [] })],
      ["/lambda/ListEventSourceMappings", opOk({ EventSourceMappings: [] })],
      ["/kinesis/ListStreams", opOk({ StreamSummaries: [] })],
      ["/sfn/ListStateMachines", opOk({ stateMachines: [] })],
      ["/sns/ListTopics", opOk({ Topics: [] })],
      ["/eventbridge/ListEventBuses", opOk({ EventBuses: [{ Name: "shop", Arn: BUS }] })],
      ["/eventbridge/ListRules", opOk({ Rules: [{ Name: "order-placed", Arn: RULE, State: "ENABLED" }] })],
      ["/eventbridge/ListTargetsByRule", opOk({ Targets: [{ Id: "t", Arn: Q("jobs") }] })],
      ["/sqs/GetQueueUrl", opOk({ QueueUrl: "http://e/0/jobs" })],
      [
        "/eventbridge/DescribeRule",
        opOk({
          Name: "order-placed",
          Arn: RULE,
          EventPattern: JSON.stringify({ source: ["demo.shop"], "detail-type": ["order.placed"] }),
        }),
      ],
    ]);
    return fetch;
  }

  test("the form starts from an event the bus's first rule matches", async () => {
    busWorld();
    renderApp(<FlowView />);
    await screen.findByTestId("flow-table");
    await userEvent.click(screen.getByRole("button", { name: "Trace a message" }));
    const panel = screen.getByRole("region", { name: "Trace a message" });
    expect(within(panel).getByLabelText("Send to")).toHaveValue(BUS);
    await waitFor(() => expect(within(panel).getByLabelText("Event source")).toHaveValue("demo.shop"));
    expect(within(panel).getByLabelText("Detail type")).toHaveValue("order.placed");
  });

  test("what the rule suggests never replaces what was typed while it was on its way", async () => {
    const fetch = busWorld();
    const inner = fetch.getMockImplementation()!;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    fetch.mockImplementation((input, init) =>
      (typeof input === "string" ? input : input instanceof URL ? input.href : input.url).includes(
        "/eventbridge/DescribeRule",
      )
        ? gate.then(() => inner(input, init))
        : inner(input, init),
    );
    renderApp(<FlowView />);
    await screen.findByTestId("flow-table");
    await userEvent.click(screen.getByRole("button", { name: "Trace a message" }));
    const panel = screen.getByRole("region", { name: "Trace a message" });
    await userEvent.type(within(panel).getByLabelText("Event source"), "somewhere.else");
    release();
    await waitFor(() => expect(posted(fetch, "/eventbridge/DescribeRule").length).toBeGreaterThan(0));
    await new Promise((r) => setTimeout(r, 50)); // the answer has been handled by now
    expect(within(panel).getByLabelText("Event source")).toHaveValue("somewhere.else");
    expect(within(panel).getByLabelText("Detail type")).toHaveValue("");
  });
});

describe("Trace a message", () => {
  test("the panel opens from the page, offers what has something connected, and says that it sends a real message", async () => {
    world();
    const panel = await open();
    expect(within(panel).getByLabelText("Send to")).toHaveValue(T);
    expect(within(panel).getByRole("option", { name: "orders (SNS topic)" })).toBeInTheDocument();
    expect(within(panel).getByText(/sends a real message to orders/i)).toBeInTheDocument();
    expect(within(panel).getByText(/never recorded as a fixture step/)).toBeInTheDocument();
    // toggling it again takes it away
    await userEvent.click(screen.getByRole("button", { name: "Trace a message" }));
    expect(screen.queryByRole("region", { name: "Trace a message" })).toBeNull();
  });

  test("a message that arrives is shown by place, with what was blocked and why, and on the diagram", async () => {
    const { w, fetch } = world();
    const panel = await open();
    await userEvent.click(within(panel).getByRole("button", { name: "Send and trace" }));

    const result = await within(panel).findByTestId("trace-result");
    const row = async (name: string) => (await within(result).findByText(name, { selector: "td" })).closest("tr")!;
    expect(within(await row("billing")).getByText("arrived")).toBeInTheDocument();
    const blocked = await row("audit");
    expect(within(blocked).getByText("blocked")).toBeInTheDocument();
    expect(within(blocked).getByText(/policy does not let this topic send to it/)).toBeInTheDocument();
    expect(
      await within(panel).findByText("Arrived at 1 of 2 places, 1 blocked before it was sent."),
    ).toBeInTheDocument();

    // one publish, with the trace id in the message and as an attribute; the topic's own call was not recorded
    const publishes = posted(fetch, "/sns/Publish");
    expect(publishes).toHaveLength(1);
    const sent = publishes[0]!.body as {
      TopicArn: string;
      Message: string;
      MessageAttributes: Record<string, { StringValue: string }>;
    };
    expect(sent.TopicArn).toBe(T);
    expect(JSON.parse(sent.Message)).toMatchObject({ hello: "trace" });
    expect(sent.MessageAttributes["trace-id"]!.StringValue).toMatch(/^trace-/);
    expect(w.sentMessage).toContain(sent.MessageAttributes["trace-id"]!.StringValue);
    // the queues were only peeked at: nothing was received, deleted or purged
    expect(posted(fetch, "DeleteMessage")).toHaveLength(0);
    expect(posted(fetch, "PurgeQueue")).toHaveLength(0);
    expect((posted(fetch, "/sqs/ReceiveMessage")[0]!.body as { VisibilityTimeout: number }).VisibilityTimeout).toBe(0);

    // on the diagram each box says how it went
    const boxes = screen.getAllByTestId("flow-diagram")[0]!;
    expect(within(boxes).getByText("arrived")).toBeInTheDocument();
    expect(within(boxes).getByText("blocked")).toBeInTheDocument();
    expect(within(boxes).getByText("sent")).toBeInTheDocument();
  });

  test("a message that cannot be sent says why, and nothing is watched", async () => {
    const { fetch } = world({ send: opFail("NotFound", "Topic does not exist", 404) as never });
    const panel = await open();
    await userEvent.click(within(panel).getByRole("button", { name: "Send and trace" }));
    expect(await within(panel).findByRole("alert")).toHaveTextContent("Topic does not exist");
    expect(screen.queryByTestId("trace-result")).toBeNull();
    expect(posted(fetch, "/sqs/ReceiveMessage")).toHaveLength(0);
  });

  test("clearing the trace takes the results off the diagram, and the send button needs a message", async () => {
    world();
    const panel = await open();
    await userEvent.clear(within(panel).getByLabelText("Message"));
    expect(within(panel).getByRole("button", { name: "Send and trace" })).toBeDisabled();
    await userEvent.type(within(panel).getByLabelText("Message"), "hello");
    await userEvent.click(within(panel).getByRole("button", { name: "Send and trace" }));
    await within(panel).findByText(/Arrived at 1 of 2 places/);
    await userEvent.click(within(panel).getByRole("button", { name: "Clear the trace" }));
    expect(screen.queryByTestId("trace-result")).toBeNull();
    await waitFor(() => expect(within(screen.getAllByTestId("flow-diagram")[0]!).queryByText("arrived")).toBeNull());
  });
});

test("the summary names what arrived, was blocked, missed and could not be told", () => {
  expect(summaryText({ arrived: 2, blocked: 0, missed: 0, unknown: 0 }, 2)).toBe("Arrived at 2 of 2 places.");
  expect(summaryText({ arrived: 1, blocked: 1, missed: 1, unknown: 1 }, 4)).toBe(
    "Arrived at 1 of 4 places, 1 blocked before it was sent, 1 not seen, 1 could not be told.",
  );
  expect(summaryText({ arrived: 1, blocked: 0, missed: 0, unknown: 0 }, 1)).toBe("Arrived at 1 of 1 place.");
});
