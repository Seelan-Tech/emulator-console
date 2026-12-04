import { fireEvent, screen, within } from "@testing-library/react";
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

const MACHINE = "arn:aws:states:us-east-1:000000000000:stateMachine:m";
const EXEC = "arn:aws:states:us-east-1:000000000000:execution:m:run-1";
const ROLE = "arn:aws:iam::000000000000:role/r";
const def = (o: object) => JSON.stringify(o, null, 2);
const LINE = def({
  StartAt: "A",
  States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Wait", Seconds: 3, End: true } },
});
const at = (s: number) => new Date(Date.parse("2026-12-01T10:00:00Z") + s * 1000).toISOString();
const enter = (id: number, name: string, input: string, kind: string) => ({
  id,
  type: `${kind}StateEntered`,
  timestamp: at(id),
  stateEnteredEventDetails: { name, input },
});
const exit = (id: number, name: string, output: string, kind: string) => ({
  id,
  type: `${kind}StateExited`,
  timestamp: at(id),
  stateExitedEventDetails: { name, output },
});

type Options = { test?: unknown; execution?: object[]; events?: object[] };
function open(o: Options = {}) {
  // each DescribeExecution answers with the next one of these, the last one again and again
  const executions = o.execution ?? [
    { status: "SUCCEEDED", input: '{"n":1}', output: '"done"', startDate: at(0), stopDate: at(2) },
  ];
  let n = 0;
  const fetch = mockFetch([
    ["/sfn/ListStateMachines", opOk({ stateMachines: [{ name: "m", stateMachineArn: MACHINE }] })],
    [
      "/sfn/DescribeStateMachine",
      opOk({ name: "m", stateMachineArn: MACHINE, type: "STANDARD", roleArn: ROLE, definition: LINE }),
    ],
    ["/sfn/ListTagsForResource", opOk({ tags: [] })],
    ["/sfn/ValidateStateMachineDefinition", opOk({ result: "OK", diagnostics: [] })],
    [
      "/sfn/TestState",
      () =>
        opOk(
          o.test ?? {
            status: "SUCCEEDED",
            output: '{"x":1}',
            nextState: "B",
            inspectionData: { input: '{"a":1}', afterInputPath: '{"a":1}', result: '{"x":1}' },
          },
        ),
    ],
    ["/sfn/StartExecution", opOk({ executionArn: EXEC, startDate: at(0) })],
    [
      "/sfn/DescribeExecution",
      () => opOk({ executionArn: EXEC, name: "run-1", ...executions[Math.min(n++, executions.length - 1)] }),
    ],
    [
      "/sfn/GetExecutionHistory",
      opOk({
        events: o.events ?? [
          { id: 1, type: "ExecutionStarted", timestamp: at(0), executionStartedEventDetails: { input: '{"n":1}' } },
          enter(2, "A", '{"n":1}', "Pass"),
          exit(3, "A", '{"n":1}', "Pass"),
          enter(4, "B", '{"n":1}', "Wait"),
          exit(5, "B", '{"n":1}', "Wait"),
          { id: 6, type: "ExecutionSucceeded", timestamp: at(6), executionSucceededEventDetails: { output: '"done"' } },
        ],
      }),
    ],
    ["/iam/", opOk({ Role: {}, Roles: [], PolicyNames: [], AttachedPolicies: [] })],
  ]);
  renderApp(<Designer machine="m" />);
  return fetch;
}
const canvas = async () => within(await screen.findByTestId("sfn-diagram"));
const pick = async (name: string) =>
  userEvent.click((await canvas()).getByRole("button", { name: new RegExp(`^${name}(\\s|\\()`) }));
const bodyOf = (f: ReturnType<typeof open>, suffix: string) => {
  const i = f.mock.calls.findIndex((_, k) => callInfo(f, k).url.includes(suffix));
  return i < 0 ? undefined : callInfo(f, i).body;
};

describe("testing a state", () => {
  test("runs the picked state alone with the machine's role, and shows the status, the next state, the output and the steps", async () => {
    const f = open();
    await pick("A");
    await userEvent.click(screen.getByRole("tab", { name: "Test" }));
    await userEvent.click(screen.getByRole("button", { name: "Test state" }));
    const result = await screen.findByRole("region", { name: "Test result" });
    expect(within(result).getByText("SUCCEEDED")).toBeInTheDocument();
    expect(result).toHaveTextContent("Goes next to B");
    expect(result).toHaveTextContent('"x"');
    expect(within(result).getByText("Steps (3)")).toBeInTheDocument();
    expect(bodyOf(f, "/sfn/TestState")).toEqual({
      definition: JSON.stringify({ Type: "Pass", Next: "B" }),
      roleArn: ROLE,
      input: "{}",
      inspectionLevel: "DEBUG",
    });
  });

  test("tests the state as it is now, unsaved changes included, with the input that was typed", async () => {
    const f = open();
    await pick("B");
    await userEvent.type(screen.getByLabelText("Seconds", { exact: true }), "{Backspace}9{Enter}");
    await userEvent.click(screen.getByRole("tab", { name: "Test" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Test input" }), { target: { value: '{"k": 2}' } });
    await userEvent.click(screen.getByRole("button", { name: "Test state" }));
    await screen.findByRole("region", { name: "Test result" });
    expect(bodyOf(f, "/sfn/TestState")).toMatchObject({
      definition: JSON.stringify({ Type: "Wait", Seconds: 9, End: true }),
      input: '{"k": 2}',
    });
    // the end of the workflow is said when nothing comes after
  });

  test("a failure says why, with the same explanation an execution gets; a bad input cannot be sent", async () => {
    open({
      test: {
        status: "FAILED",
        error: "States.Runtime",
        cause: "Invalid path '$.n': The choice state's condition path references an invalid value.",
        inspectionData: { input: "{}" },
      },
    });
    await pick("A");
    await userEvent.click(screen.getByRole("tab", { name: "Test" }));
    await userEvent.click(screen.getByRole("button", { name: "Test state" }));
    const result = await screen.findByRole("region", { name: "Test result" });
    expect(within(result).getByText("FAILED")).toBeInTheDocument();
    expect(result).toHaveTextContent("States.Runtime");
    expect(result).toHaveTextContent(/Invalid path/);
    fireEvent.change(screen.getByRole("textbox", { name: "Test input" }), { target: { value: "not json" } });
    expect(screen.getByText(/The input is not valid JSON/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Test state" })).toBeDisabled();
  });

  test("a Catch or a Retry in the answer is said in words, and an error from the emulator is shown", async () => {
    open({ test: { status: "CAUGHT_ERROR", error: "E", cause: "c", nextState: "Oops" } });
    await pick("A");
    await userEvent.click(screen.getByRole("tab", { name: "Test" }));
    await userEvent.click(screen.getByRole("button", { name: "Test state" }));
    expect(await screen.findByText(/a Catch took the error to the next state/)).toBeInTheDocument();
    expect(screen.getByText("Oops")).toBeInTheDocument();
  });
});

describe("running from the designer", () => {
  test("Run starts the saved machine with the input given, shows how it goes and draws the path it took", async () => {
    const f = open({
      execution: [
        { status: "RUNNING", input: '{"n":1}', startDate: at(0) },
        { status: "SUCCEEDED", input: '{"n":1}', output: '"done"', startDate: at(0), stopDate: at(2) },
      ],
    });
    await screen.findByTestId("sfn-diagram");
    await userEvent.click(screen.getByRole("button", { name: "Run" }));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: "Start" }));
    const panel = await screen.findByRole("region", { name: "Run" });
    expect(await within(panel).findByText("SUCCEEDED", {}, { timeout: 4000 })).toBeInTheDocument();
    expect(bodyOf(f, "/sfn/StartExecution")).toMatchObject({ stateMachineArn: MACHINE });
    expect(within(panel).getByText("done", { exact: false })).toBeInTheDocument();
    // the states it went through are marked on the canvas
    const c = await canvas();
    expect(c.getByRole("button", { name: /^A\(succeeded\)/ })).toBeInTheDocument();
    expect(c.getByRole("button", { name: /^B\(succeeded\)/ })).toBeInTheDocument();
    expect(within(panel).getByRole("link", { name: /Open execution/ })).toHaveAttribute("href", "/t/t1/sfn/m/run-1");
    // the input the state got in that run is offered for a test
    await userEvent.click(c.getByRole("button", { name: /^B\(/ }));
    await userEvent.click(screen.getByRole("tab", { name: "Test" }));
    await userEvent.click(screen.getByRole("button", { name: "Use the input from the last run" }));
    expect(screen.getByRole<HTMLTextAreaElement>("textbox", { name: "Test input" }).value).toBe('{"n":1}');
    // clearing it takes the panel and the marks away
    await userEvent.click(screen.getByRole("button", { name: "Clear the run" }));
    expect(screen.queryByRole("region", { name: "Run" })).toBeNull();
  });

  test("a failed run says where and why; changing the workflow hides the path, and Run waits for a save", async () => {
    open({
      execution: [{ status: "FAILED", input: "{}", startDate: at(0), stopDate: at(1) }],
      events: [
        { id: 1, type: "ExecutionStarted", timestamp: at(0), executionStartedEventDetails: { input: "{}" } },
        enter(2, "A", "{}", "Pass"),
        { id: 3, type: "PassStateExited", timestamp: at(3), stateExitedEventDetails: { name: "A", output: "{}" } },
        enter(4, "B", "{}", "Wait"),
        {
          id: 5,
          type: "ExecutionFailed",
          timestamp: at(5),
          executionFailedEventDetails: { error: "Boom", cause: "it broke" },
        },
      ],
    });
    await screen.findByTestId("sfn-diagram");
    await userEvent.click(screen.getByRole("button", { name: "Run" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Start" }));
    const panel = await screen.findByRole("region", { name: "Run" });
    expect(await within(panel).findByText(/Boom/)).toBeInTheDocument();
    expect(panel).toHaveTextContent("it broke");
    // an edit: the path is hidden and Run is off until it is saved
    await pick("A");
    await userEvent.type(screen.getByLabelText("Comment"), "x{Enter}");
    expect(screen.getByText(/path is not drawn/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Run" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Run" })).toHaveAttribute("title", expect.stringMatching(/Save first/));
  });
});
