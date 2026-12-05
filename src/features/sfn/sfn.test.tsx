import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import { callInfo, mockFetch, opOk, renderApp } from "../../../tests/support/render";
import { STATES_TRUST_POLICY, TEMPLATES } from "./logic";
import { StateMachineView } from "./machine-view";
import { StateMachines } from "./machines";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/" }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// CodeMirror cannot be laid out by jsdom; a textarea stands in for it.
vi.mock("@uiw/react-codemirror", () => ({
  default: ({ value, onChange, ...p }: { value: string; onChange?: (v: string) => void }) => (
    <textarea aria-label="editor" value={value} onChange={(e) => onChange?.(e.target.value)} {...p} />
  ),
  EditorView: { contentAttributes: { of: () => [] } },
  ViewPlugin: { fromClass: () => ({}) },
}));
afterEach(() => vi.unstubAllGlobals());

const ARN = (n: string) => `arn:aws:states:us-east-1:000000000000:stateMachine:${n}`;
const ROLE = "arn:aws:iam::000000000000:role/runner";
const SQS_TASK = JSON.stringify({
  StartAt: "T",
  States: { T: { Type: "Task", Resource: "arn:aws:states:::sqs:sendMessage", End: true } },
});

describe("StateMachines", () => {
  test("lists the machines with their type and the status of the latest execution; an Express machine has none", async () => {
    const fetch = mockFetch([
      [
        "/sfn/ListStateMachines",
        opOk({
          stateMachines: [
            { name: "quick", stateMachineArn: ARN("quick"), type: "EXPRESS" },
            { name: "orders", stateMachineArn: ARN("orders"), type: "STANDARD" },
          ],
        }),
      ],
      ["/sfn/ListExecutions", opOk({ executions: [{ status: "FAILED" }] })],
      ["/iam/ListRoles", opOk({ Roles: [] })],
    ]);
    renderApp(<StateMachines />);
    const orders = (await screen.findByRole("link", { name: "orders" })).closest("tr")!;
    expect(within(orders).getByText("FAILED")).toBeInTheDocument();
    expect(within(orders).getByText("Standard")).toBeInTheDocument();
    const quick = screen.getByRole("link", { name: "quick" }).closest("tr")!;
    expect(within(quick).getByText("Express")).toBeInTheDocument();
    // sorted by name, and no executions were asked for the Express machine
    const names = screen.getAllByRole("link").map((l) => l.textContent);
    expect(names.indexOf("orders")).toBeLessThan(names.indexOf("quick"));
    const asked = fetch.mock.calls.filter((_, i) => callInfo(fetch, i).url.includes("/sfn/ListExecutions"));
    expect(asked).toHaveLength(1);
  });

  test("a deleted machine is gone at once, even while the emulator still lists it", async () => {
    // the emulator deletes a machine a moment after it says so, and lists it until then
    const fetch = mockFetch([
      ["/sfn/ListStateMachines", opOk({ stateMachines: [{ name: "orders", stateMachineArn: ARN("orders") }] })],
      ["/sfn/ListExecutions", opOk({ executions: [] })],
      ["/sfn/DeleteStateMachine", opOk({})],
    ]);
    renderApp(<StateMachines />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete state machine orders" }));
    const dialog = screen.getByRole("dialog");
    await userEvent.type(within(dialog).getByLabelText("Confirmation"), "orders");
    await userEvent.click(within(dialog).getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "orders" })).toBeNull());
    expect(await screen.findByText("No state machines yet")).toBeInTheDocument();
    expect(
      callInfo(
        fetch,
        fetch.mock.calls.findIndex((_, i) => callInfo(fetch, i).url.includes("DeleteStateMachine")),
      ).body,
    ).toEqual({
      stateMachineArn: ARN("orders"),
    });
  });

  test("with no machines it says what to do", async () => {
    mockFetch([["/sfn/ListStateMachines", opOk({ stateMachines: [] })]]);
    renderApp(<StateMachines />);
    expect(await screen.findByText("No state machines yet")).toBeInTheDocument();
  });

  test("creating a machine sends the template, the type and the role; only roles Step Functions can use are offered", async () => {
    const fetch = mockFetch([
      ["/sfn/ListStateMachines", opOk({ stateMachines: [] })],
      [
        "/iam/ListRoles",
        opOk({
          Roles: [
            { RoleName: "runner", Arn: ROLE, AssumeRolePolicyDocument: encodeURIComponent(STATES_TRUST_POLICY) },
            {
              RoleName: "lambda-only",
              Arn: "arn:aws:iam::000000000000:role/lambda-only",
              AssumeRolePolicyDocument: JSON.stringify({
                Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" } }],
              }),
            },
          ],
        }),
      ],
      ["/sfn/CreateStateMachine", opOk({ stateMachineArn: ARN("new-one") })],
    ]);
    renderApp(<StateMachines />);
    await userEvent.click((await screen.findAllByRole("button", { name: /Create state machine/ }))[0]!);
    await userEvent.type(screen.getByLabelText("Name"), "new-one");
    const pick = await screen.findByRole("combobox", { name: "Pick a role Step Functions can use" });
    expect(within(pick).getByRole("option", { name: "runner" })).toBeInTheDocument();
    expect(within(pick).queryByRole("option", { name: "lambda-only" })).toBeNull();
    expect(screen.getByText(/1 other role cannot be used/)).toBeInTheDocument();
    await userEvent.selectOptions(pick, ROLE);
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() =>
      expect(fetch.mock.calls.some((_, i) => callInfo(fetch, i).url.includes("/sfn/CreateStateMachine"))).toBe(true),
    );
    const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes("/sfn/CreateStateMachine"));
    expect(callInfo(fetch, i).body).toEqual({
      name: "new-one",
      type: "STANDARD",
      definition: JSON.stringify(TEMPLATES[0]!.definition, null, 2),
      roleArn: ROLE,
    });
  });

  test("Create a role makes the role with the Step Functions trust and attaches a policy for the tasks", async () => {
    const fetch = mockFetch([
      ["/sfn/ListStateMachines", opOk({ stateMachines: [] })],
      ["/iam/ListRoles", opOk({ Roles: [] })],
      ["/iam/CreateRole", opOk({ Role: { Arn: ROLE } })],
      ["/iam/PutRolePolicy", opOk({})],
    ]);
    renderApp(<StateMachines />);
    await userEvent.click((await screen.findAllByRole("button", { name: /Create state machine/ }))[0]!);
    await userEvent.type(screen.getByLabelText("Name"), "demo");
    await userEvent.click(screen.getByRole("button", { name: "Create a role" }));
    await waitFor(() => expect(screen.getByLabelText("Role ARN")).toHaveValue(ROLE));
    const call = (op: string) => {
      const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes(`/iam/${op}`));
      return callInfo(fetch, i).body as Record<string, string>;
    };
    expect(call("CreateRole")).toEqual({ RoleName: "demo-role", AssumeRolePolicyDocument: STATES_TRUST_POLICY });
    expect(call("PutRolePolicy")).toMatchObject({ RoleName: "demo-role", PolicyName: "task-integrations" });
    const allowed = (JSON.parse(call("PutRolePolicy").PolicyDocument!) as { Statement: { Action: string[] }[] })
      .Statement[0]!.Action;
    expect(allowed).toEqual(expect.arrayContaining(["lambda:InvokeFunction", "sqs:SendMessage", "sns:Publish"]));
  });

  test("a name Step Functions refuses is said before anything is sent", async () => {
    mockFetch([
      ["/sfn/ListStateMachines", opOk({ stateMachines: [] })],
      ["/iam/ListRoles", opOk({ Roles: [] })],
    ]);
    renderApp(<StateMachines />);
    await userEvent.click((await screen.findAllByRole("button", { name: /Create state machine/ }))[0]!);
    await userEvent.type(screen.getByLabelText("Name"), "a/b");
    expect(screen.getByRole("alert")).toHaveTextContent("cannot contain “/”");
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
  });
});

describe("StateMachineView", () => {
  function routes(o: { trust: boolean; definition?: string; type?: string; executions?: unknown[] }) {
    return mockFetch([
      ["/sfn/ListStateMachines", opOk({ stateMachines: [{ name: "orders", stateMachineArn: ARN("orders") }] })],
      [
        "/sfn/DescribeStateMachine",
        opOk({
          name: "orders",
          stateMachineArn: ARN("orders"),
          type: o.type ?? "STANDARD",
          roleArn: ROLE,
          definition: o.definition ?? SQS_TASK,
        }),
      ],
      [
        "/iam/GetRole",
        opOk({
          Role: {
            AssumeRolePolicyDocument: o.trust
              ? STATES_TRUST_POLICY
              : JSON.stringify({ Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" } }] }),
          },
        }),
      ],
      ["/sfn/ListExecutions", opOk({ executions: o.executions ?? [] })],
      ["/sfn/StartExecution", opOk({ executionArn: "arn:exec" })],
      ["/sfn/UpdateStateMachine", opOk({})],
    ]);
  }

  test("a role that cannot be assumed is said on the page and again before a start, which still goes ahead", async () => {
    const fetch = routes({ trust: false });
    renderApp(<StateMachineView machine="orders" />);
    expect(await screen.findByText("Step Functions cannot assume it")).toBeInTheDocument();
    expect(screen.getByText(/Task states in this machine will fail/)).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: /Start execution/ })[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText(/“runner” cannot be assumed by states\.amazonaws\.com/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    await waitFor(() =>
      expect(fetch.mock.calls.some((_, i) => callInfo(fetch, i).url.includes("/sfn/StartExecution"))).toBe(true),
    );
    const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes("/sfn/StartExecution"));
    expect(callInfo(fetch, i).body).toEqual({ stateMachineArn: ARN("orders"), input: "{}" });
  });

  test("the Start dialog opens with an input that has what the definition's choice reads", async () => {
    routes({
      trust: true,
      definition: JSON.stringify({
        StartAt: "C",
        States: {
          C: { Type: "Choice", Choices: [{ Variable: "$.n", NumericGreaterThan: 5, Next: "Y" }], Default: "Y" },
          Y: { Type: "Succeed" },
        },
      }),
    });
    renderApp(<StateMachineView machine="orders" />);
    await userEvent.click((await screen.findAllByRole("button", { name: /Start execution/ }))[0]!);
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("textbox", { name: /editor|Execution input/i })).toHaveValue('{\n  "n": 6\n}');
  });

  test("a role Step Functions can use says so, and the start dialog has no warning", async () => {
    routes({ trust: true });
    renderApp(<StateMachineView machine="orders" />);
    expect(await screen.findByText("Step Functions can use it")).toBeInTheDocument();
    await userEvent.click(screen.getAllByRole("button", { name: /Start execution/ })[0]!);
    expect(within(await screen.findByRole("dialog")).queryByRole("status")).toBeNull();
  });

  test("an input that is not JSON blocks the start", async () => {
    routes({ trust: true });
    renderApp(<StateMachineView machine="orders" />);
    await userEvent.click((await screen.findAllByRole("button", { name: /Start execution/ }))[0]!);
    const dialog = await screen.findByRole("dialog");
    const input = within(dialog).getByRole("textbox", { name: /editor|Execution input/i });
    await userEvent.clear(input);
    await userEvent.type(input, "{{");
    expect(within(dialog).getByRole("alert")).toHaveTextContent("The input is not valid JSON");
    expect(within(dialog).getByRole("button", { name: "Start" })).toBeDisabled();
  });

  test("executions are listed with their status; an Express machine says its executions are not kept", async () => {
    routes({
      trust: true,
      executions: [
        { executionArn: "a", name: "run-1", status: "SUCCEEDED", startDate: "2026-11-29T10:00:00Z" },
        { executionArn: "b", name: "run-2", status: "RUNNING", startDate: "2026-11-29T10:01:00Z" },
      ],
    });
    const { unmount } = renderApp(<StateMachineView machine="orders" />);
    const row = (await screen.findByText("run-1")).closest("tr")!;
    expect(within(row).getByText("SUCCEEDED")).toBeInTheDocument();
    expect(screen.getByText("RUNNING")).toBeInTheDocument();
    unmount();
    routes({ trust: true, type: "EXPRESS" });
    renderApp(<StateMachineView machine="orders" />);
    expect(await screen.findByText("Express executions are not kept")).toBeInTheDocument();
  });

  test("the definition can be saved once it has no errors", async () => {
    const fetch = routes({ trust: true });
    renderApp(<StateMachineView machine="orders" />);
    await userEvent.click(await screen.findByRole("tab", { name: "Definition" }));
    const save = screen.getByRole("button", { name: /Save definition/ });
    expect(save).toBeDisabled(); // nothing changed
    const editor = screen.getByRole("textbox", { name: /editor|State machine definition/i });
    await userEvent.clear(editor);
    await userEvent.type(editor, "{{");
    expect(screen.getAllByRole("alert")[0]).toHaveTextContent("Not valid JSON");
    expect(save).toBeDisabled();
    await userEvent.clear(editor);
    await userEvent.click(editor);
    await userEvent.paste('{"StartAt":"A","States":{"A":{"Type":"Succeed"}}}');
    expect(save).toBeEnabled();
    await userEvent.click(save);
    await waitFor(() =>
      expect(fetch.mock.calls.some((_, i) => callInfo(fetch, i).url.includes("/sfn/UpdateStateMachine"))).toBe(true),
    );
  });

  test("the Diagram tab draws the definition and lists its transitions as a table", async () => {
    routes({
      trust: true,
      definition: JSON.stringify({
        StartAt: "C",
        States: {
          C: { Type: "Choice", Choices: [{ Variable: "$.ok", BooleanEquals: true, Next: "Yes" }], Default: "No" },
          Yes: { Type: "Succeed" },
          No: { Type: "Fail", Error: "Nope" },
        },
      }),
    });
    renderApp(<StateMachineView machine="orders" />);
    await userEvent.click(await screen.findByRole("tab", { name: "Diagram" }));
    const table = await screen.findByTestId("sfn-transitions");
    const rows = within(table)
      .getAllByRole("row")
      .map((r) => r.textContent);
    expect(rows).toEqual(["FromToWhen", "StartCstart", "CYes$.ok = true", "CNodefault"]);
    expect(screen.getByTestId("sfn-diagram")).toHaveTextContent("Choice · 1 choices");
  });

  test("a machine that does not exist says so", async () => {
    mockFetch([["/sfn/ListStateMachines", opOk({ stateMachines: [] })]]);
    renderApp(<StateMachineView machine="ghost" />);
    expect(await screen.findByText("No such state machine")).toBeInTheDocument();
  });
});
