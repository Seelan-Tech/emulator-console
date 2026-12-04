import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import { callInfo, mockFetch, opOk, renderApp } from "../../../../tests/support/render";
import { Designer } from "./designer";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn(), replace: vi.fn() }), usePathname: () => "/" }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// CodeMirror cannot be laid out by jsdom; a textarea named after the label the editor was given stands in for it.
vi.mock("@uiw/react-codemirror", () => ({
  default: ({
    value,
    onChange,
    extensions,
  }: {
    value: string;
    onChange?: (v: string) => void;
    extensions?: unknown[];
  }) => {
    const label = (extensions as { __label?: string }[] | undefined)?.find((e) => e && "__label" in e)?.__label;
    return <textarea aria-label={label ?? "editor"} value={value} onChange={(e) => onChange?.(e.target.value)} />;
  },
  EditorView: { contentAttributes: { of: (a: Record<string, string>) => ({ __label: a["aria-label"] }) } },
  ViewPlugin: { fromClass: () => ({}) },
}));
afterEach(() => vi.unstubAllGlobals());

const ARN = "arn:aws:states:::sqs:sendMessage";
const MACHINE = "arn:aws:states:us-east-1:000000000000:stateMachine:m";
const ROLE = "arn:aws:iam::000000000000:role/r";
const QUEUE = "http://emulator:9297/000000000000/orders";
const def = (o: object) => JSON.stringify(o, null, 2);
const SQS = def({
  StartAt: "Send",
  States: {
    Send: {
      Type: "Task",
      Resource: ARN,
      Parameters: { QueueUrl: "", "MessageBody.$": "$", DelaySeconds: 5 },
      Comment: "kept",
      Next: "Done",
    },
    Done: { Type: "Succeed" },
  },
});
const POLICY = (action: string) => ({
  PolicyDocument: encodeURIComponent(
    JSON.stringify({ Statement: [{ Effect: "Allow", Action: action, Resource: "*" }] }),
  ),
});

function open(definition = SQS, role: { names: string[]; action?: string } = { names: [] }) {
  return mockFetch([
    ["/sfn/ListStateMachines", opOk({ stateMachines: [{ name: "m", stateMachineArn: MACHINE }] })],
    [
      "/sfn/DescribeStateMachine",
      opOk({ name: "m", stateMachineArn: MACHINE, type: "STANDARD", roleArn: ROLE, definition }),
    ],
    ["/sfn/ListTagsForResource", opOk({ tags: [] })],
    ["/sfn/ValidateStateMachineDefinition", opOk({ result: "OK", diagnostics: [] })],
    [
      "/lambda/ListFunctions",
      opOk({ Functions: [{ FunctionName: "f", FunctionArn: "arn:aws:lambda:us-east-1:0:function:f" }] }),
    ],
    ["/sqs/ListQueues", opOk({ QueueUrls: [QUEUE] })],
    ["/dynamodb/ListTables", opOk({ TableNames: ["orders"] })],
    ["/iam/ListRolePolicies", opOk({ PolicyNames: role.names })],
    ["/iam/GetRolePolicy", opOk(POLICY(role.action ?? "sqs:SendMessage"))],
    ["/iam/ListAttachedRolePolicies", opOk({ AttachedPolicies: [] })],
    ["/iam/PutRolePolicy", opOk({})],
    ["/iam/GetRole", opOk({ Role: {} })],
    ["/iam/ListRoles", opOk({ Roles: [] })],
  ]);
}
// Opens the designer with a definition, and picks a state on the canvas.
const show = async (fn = SQS, pick?: string) => {
  const f = open(fn);
  renderApp(<Designer machine="m" />);
  const first = pick ?? (JSON.parse(fn) as { StartAt: string }).StartAt;
  const canvas = within(await screen.findByTestId("sfn-diagram"));
  await userEvent.click(canvas.getByRole("button", { name: new RegExp(`^${first}`) }));
  return f;
};
const codeText = async () => {
  await userEvent.click(screen.getByRole("tab", { name: "Code" }));
  const text = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "State machine definition" }).value;
  await userEvent.click(screen.getByRole("tab", { name: "Design" }));
  return JSON.parse(text) as { StartAt: string; States: Record<string, Record<string, unknown>> };
};

describe("actions on the canvas", () => {
  test("an action picked up in the palette becomes a Task on that integration, with its own name, and is picked", async () => {
    await show();
    const tile = await screen.findByRole("button", { name: /Invoke function/ });
    await userEvent.click(tile);
    await userEvent.click(await screen.findByRole("button", { name: "Insert a state between Send and Done" }));
    const out = await codeText();
    expect(out.States["Invoke function"]).toEqual({
      Type: "Task",
      Resource: "arn:aws:states:::lambda:invoke",
      Parameters: { FunctionName: "", "Payload.$": "$" },
      OutputPath: "$.Payload",
      Next: "Done",
    });
    expect(out.States.Send!.Next).toBe("Invoke function");
    expect(screen.getByLabelText("State name")).toHaveValue("Invoke function");
    expect(screen.getByLabelText("Function")).toBeInTheDocument();
  });

  test("the dialog offers the actions, named with their service", async () => {
    await show();
    await userEvent.click(await screen.findByRole("button", { name: "Insert a state between Send and Done" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /DynamoDB: Put item/ }));
    expect(Object.keys((await codeText()).States)).toEqual(["Send", "Put item", "Done"]);
  });

  test("an action dropped on a + is placed there", async () => {
    await show();
    const target = await screen.findByRole("button", { name: "Insert a state between Send and Done" });
    fireEvent.drop(target, { dataTransfer: { getData: () => "sns-publish", setData: vi.fn() } });
    expect((await codeText()).States["Publish message"]).toMatchObject({ Resource: "arn:aws:states:::sns:publish" });
  });
});

describe("the form of an action", () => {
  test("the resource is picked from what exists, and only its own parameter changes", async () => {
    await show();
    const queue = await screen.findByLabelText("Queue");
    await waitFor(() => expect(document.querySelectorAll("#insp-action-QueueUrl-options option")).toHaveLength(1));
    expect(document.querySelector("#insp-action-QueueUrl-options option")).toHaveValue(QUEUE);
    await userEvent.clear(queue);
    await userEvent.type(queue, `${QUEUE}{Enter}`);
    const out = (await codeText()).States.Send!;
    expect(out.Parameters).toEqual({ QueueUrl: QUEUE, "MessageBody.$": "$", DelaySeconds: 5 });
    expect(out.Comment).toBe("kept");
  });

  test("JSON the call takes is applied to its own key", async () => {
    await show(
      def({
        StartAt: "Get",
        States: {
          Get: {
            Type: "Task",
            Resource: "arn:aws:states:::dynamodb:getItem",
            Parameters: { TableName: "orders", Key: { id: { S: "1" } } },
            End: true,
          },
        },
      }),
    );
    const key = await screen.findByRole("textbox", { name: "Key" });
    fireEvent.change(key, { target: { value: '{"id": {"S": "2"}}' } });
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect((await codeText()).States.Get!.Parameters).toEqual({ TableName: "orders", Key: { id: { S: "2" } } });
  });

  test("a Task that is not one of the actions has its Resource as text, and a timeout", async () => {
    await show(
      def({
        StartAt: "T",
        States: { T: { Type: "Task", Resource: "arn:aws:lambda:us-east-1:0:function:f", End: true } },
      }),
    );
    const resource = await screen.findByLabelText("Resource");
    expect(resource).toHaveValue("arn:aws:lambda:us-east-1:0:function:f");
    await userEvent.type(screen.getByLabelText("Timeout (seconds)"), "abc{Enter}");
    expect(screen.getByRole("alert", { name: "" })).toHaveTextContent(/whole number/);
    await userEvent.clear(screen.getByLabelText("Timeout (seconds)"));
    await userEvent.type(screen.getByLabelText("Timeout (seconds)"), "30{Enter}");
    expect((await codeText()).States.T).toMatchObject({ TimeoutSeconds: 30 });
  });
});

describe("error handling", () => {
  const open2 = async () => {
    await show();
    await userEvent.click(await screen.findByRole("tab", { name: "Error handling" }));
  };

  test("a retry is added with defaults, edited, validated and removed; the state's other fields stay", async () => {
    await open2();
    await userEvent.click(screen.getByRole("button", { name: /Add retry/ }));
    let out = (await codeText()).States.Send!;
    expect(out.Retry).toEqual([{ ErrorEquals: ["States.ALL"], IntervalSeconds: 1, MaxAttempts: 3, BackoffRate: 2 }]);
    expect(out.Comment).toBe("kept");
    await userEvent.click(screen.getByRole("tab", { name: "Error handling" }));
    const attempts = screen.getByLabelText("Max attempts");
    await userEvent.clear(attempts);
    await userEvent.type(attempts, "0{Enter}");
    expect(screen.getByText(/Max attempts is a whole number, 1 or more/)).toBeInTheDocument();
    await userEvent.clear(attempts);
    await userEvent.type(attempts, "5{Enter}");
    const errors = screen.getByLabelText("Errors");
    await userEvent.clear(errors);
    await userEvent.type(errors, "States.Timeout, Boom{Enter}");
    out = (await codeText()).States.Send!;
    expect(out.Retry).toEqual([
      { ErrorEquals: ["States.Timeout", "Boom"], IntervalSeconds: 1, MaxAttempts: 5, BackoffRate: 2 },
    ]);
    await userEvent.click(screen.getByRole("tab", { name: "Error handling" }));
    await userEvent.click(screen.getByRole("button", { name: "Remove retry 1" }));
    expect((await codeText()).States.Send).not.toHaveProperty("Retry");
  });

  test("a catch goes to another state and shows on the diagram as a line", async () => {
    await open2();
    await userEvent.click(screen.getByRole("button", { name: /Add catch/ }));
    const out = (await codeText()).States.Send!;
    expect(out.Catch).toEqual([{ ErrorEquals: ["States.ALL"], Next: "Done", ResultPath: "$.error" }]);
    expect(screen.getByText("catch States.ALL")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("tab", { name: "Error handling" }));
    await userEvent.type(screen.getByLabelText("Result path"), "{Backspace}", { initialSelectionStart: 0 });
    const path = screen.getByLabelText("Result path");
    await userEvent.clear(path);
    await userEvent.type(path, "nope{Enter}");
    expect(screen.getByText(/A path starts with \$/)).toBeInTheDocument();
  });
});

describe("the role check", () => {
  test("says what the role lacks for the actions in use, and one click adds it", async () => {
    const f = open(SQS, { names: [], action: "sqs:SendMessage" });
    renderApp(<Designer machine="m" />);
    const banner = await screen.findByText(/does not allow/);
    expect(banner).toHaveTextContent("sqs:SendMessage");
    expect(banner).toHaveTextContent("“Send” will fail");
    await userEvent.click(screen.getByRole("button", { name: "Add permissions" }));
    const put = () => f.mock.calls.map((_, i) => callInfo(f, i)).find((c) => c.url.includes("/iam/PutRolePolicy"));
    await waitFor(() => expect(put()).toBeDefined());
    const call = put()!;
    const body = call.body as { RoleName: string; PolicyName: string; PolicyDocument: string };
    expect(body).toMatchObject({ RoleName: "r", PolicyName: "designer-actions" });
    expect(JSON.parse(body.PolicyDocument).Statement[0]).toEqual({
      Effect: "Allow",
      Action: ["sqs:SendMessage"],
      Resource: "*",
    });
  });

  test("says nothing when the role allows the actions", async () => {
    open(SQS, { names: ["p"], action: "sqs:*" });
    renderApp(<Designer machine="m" />);
    await screen.findByText("Send");
    await waitFor(() => expect(screen.queryByText(/does not allow/)).not.toBeInTheDocument());
  });
});
