import { screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import { callInfo, mockFetch, opOk, renderApp } from "../../../tests/support/render";
import { executionArn, ExecutionView } from "./execution-view";

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }), usePathname: () => "/" }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
afterEach(() => vi.unstubAllGlobals());

const MACHINE = "arn:aws:states:us-east-1:000000000000:stateMachine:orders";
const EXEC = "arn:aws:states:us-east-1:000000000000:execution:orders:run-1";
const at = (s: number) => new Date(Date.parse("2026-11-29T10:00:00Z") + s * 1000).toISOString();
const entered = (id: number, name: string, input: string, kind = "Pass", s = 0) => ({
  id,
  type: `${kind}StateEntered`,
  timestamp: at(s),
  stateEnteredEventDetails: { name, input },
});
const exited = (id: number, name: string, output: string, kind = "Pass", s = 0) => ({
  id,
  type: `${kind}StateExited`,
  timestamp: at(s),
  stateExitedEventDetails: { name, output },
});
const started = {
  id: 1,
  type: "ExecutionStarted",
  timestamp: at(0),
  executionStartedEventDetails: { input: '{"n":1}' },
};

function routes(described: object, events: object[], extra: [string, unknown][] = []) {
  return mockFetch([
    ["/sfn/ListStateMachines", opOk({ stateMachines: [{ name: "orders", stateMachineArn: MACHINE }] })],
    [
      "/sfn/DescribeStateMachine",
      opOk({
        definition: JSON.stringify({
          StartAt: "Hello",
          States: { Hello: { Type: "Pass", Next: "W" }, W: { Type: "Wait", Seconds: 2, End: true } },
        }),
      }),
    ],
    ["/sfn/DescribeExecution", opOk({ executionArn: EXEC, name: "run-1", ...described })],
    ["/sfn/GetExecutionHistory", opOk({ events })],
    ...extra,
  ]);
}

test("an execution ARN is its machine's ARN with the execution's name", () => {
  expect(executionArn(MACHINE, "run-1")).toBe(EXEC);
});

describe("ExecutionView", () => {
  test("a finished execution shows its input, output and a row per state with its duration", async () => {
    const fetch = routes(
      { status: "SUCCEEDED", input: '{"n":1}', output: '{"x":1}', startDate: at(0), stopDate: at(2) },
      [
        started,
        entered(2, "Hello", '{"n":1}', "Pass", 0),
        exited(3, "Hello", '{"x":1}', "Pass", 0),
        entered(4, "W", '{"x":1}', "Wait", 0),
        exited(5, "W", '{"x":1}', "Wait", 2),
        { id: 6, type: "ExecutionSucceeded", timestamp: at(2), executionSucceededEventDetails: { output: '{"x":1}' } },
      ],
    );
    renderApp(<ExecutionView machine="orders" execution="run-1" />);
    expect(await screen.findByText("SUCCEEDED")).toBeInTheDocument();
    const states = within(await screen.findByTestId("sfn-states")).getAllByRole("listitem");
    expect(states).toHaveLength(2);
    expect(states[0]).toHaveTextContent("Hello");
    expect(states[1]).toHaveTextContent("W");
    expect(states[1]).toHaveTextContent("2.0 s");
    expect(screen.getByText("Took")).toBeInTheDocument();
    // the execution was found through its machine, not guessed
    const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes("/sfn/DescribeExecution"));
    expect(callInfo(fetch, i).body).toEqual({ executionArn: EXEC });
    expect(screen.queryByRole("region", { name: "Why it failed" })).toBeNull();
  });

  test("the path shows each state it entered with how it ended, and a state it did not reach is not marked", async () => {
    routes({ status: "RUNNING", input: "{}", startDate: at(0) }, [
      started,
      entered(2, "Hello", "{}", "Pass", 0),
      exited(3, "Hello", "{}", "Pass", 0),
      entered(4, "W", "{}", "Wait", 0),
    ]);
    renderApp(<ExecutionView machine="orders" execution="run-1" />);
    const path = await screen.findByRole("region", { name: "Path" });
    expect(within(path).getByText("Hello")).toBeInTheDocument();
    expect(path).toHaveTextContent("Hello (succeeded)");
    expect(path).toHaveTextContent("W (running)");
    expect(path).toHaveTextContent("Start");
  });

  test("a failed task says where and why first, explains the role problem, and its row is open with the attempts", async () => {
    const cause =
      "User: x is not authorized to perform: lambda:InvokeFunction on resource: arn:aws:lambda:us-east-1:0:function:f because no identity-based policy allows it";
    const attempt = (id: number) => [
      {
        id,
        type: "LambdaFunctionScheduled",
        timestamp: at(0),
        lambdaFunctionScheduledEventDetails: { resource: "arn:aws:lambda:us-east-1:0:function:f" },
      },
      { id: id + 1, type: "LambdaFunctionStarted", timestamp: at(0) },
      {
        id: id + 2,
        type: "LambdaFunctionFailed",
        timestamp: at(0),
        lambdaFunctionFailedEventDetails: { error: "Lambda.AWSLambdaException", cause },
      },
    ];
    routes({ status: "FAILED", input: "{}", error: "Lambda.AWSLambdaException", cause }, [
      started,
      entered(2, "Call", "{}", "Task", 0),
      ...attempt(3),
      ...attempt(6),
      {
        id: 9,
        type: "ExecutionFailed",
        timestamp: at(1),
        executionFailedEventDetails: { error: "Lambda.AWSLambdaException", cause },
      },
    ]);
    renderApp(<ExecutionView machine="orders" execution="run-1" />);
    const why = await screen.findByRole("region", { name: "Why it failed" });
    expect(why).toHaveTextContent("Failed in “Call”: Lambda.AWSLambdaException");
    expect(why).toHaveTextContent("no policy allowing lambda:InvokeFunction");
    const row = within(screen.getByTestId("sfn-states")).getByRole("listitem");
    expect(row).toHaveTextContent("2 attempts");
    expect(row.querySelector("details")).toHaveAttribute("open");
    expect(row).toHaveTextContent("LambdaFunctionScheduled → LambdaFunctionStarted → LambdaFunctionFailed");
  });

  test("a failed Choice names the path the input did not have", async () => {
    const cause =
      "An error occurred while executing the state 'Check' (entered at the event id #2). Invalid path '$.n': The choice state's condition path references an invalid value.";
    routes({ status: "FAILED", input: "{}", error: "States.Runtime", cause }, [
      started,
      entered(2, "Check", "{}", "Choice", 0),
      {
        id: 3,
        type: "ExecutionFailed",
        timestamp: at(0),
        executionFailedEventDetails: { error: "States.Runtime", cause },
      },
    ]);
    renderApp(<ExecutionView machine="orders" execution="run-1" />);
    const why = await screen.findByRole("region", { name: "Why it failed" });
    expect(why).toHaveTextContent("“Check” reads $.n, which the input it received does not have");
    expect(why).toHaveTextContent("guard the choice with IsPresent");
  });

  test("a running execution can be stopped, after a confirmation", async () => {
    const fetch = routes(
      { status: "RUNNING", input: "{}", startDate: at(0) },
      [started, entered(2, "W", "{}", "Wait", 0)],
      [["/sfn/StopExecution", opOk({})]],
    );
    renderApp(<ExecutionView machine="orders" execution="run-1" />);
    expect((await screen.findAllByText("Not finished yet")).length).toBeGreaterThan(0);
    await userEvent.click(screen.getByRole("button", { name: /Stop/ }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Stop" }));
    await waitFor(() =>
      expect(fetch.mock.calls.some((_, n) => callInfo(fetch, n).url.includes("/sfn/StopExecution"))).toBe(true),
    );
    const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes("/sfn/StopExecution"));
    expect(callInfo(fetch, i).body).toEqual({ executionArn: EXEC });
  });

  test("a finished execution has no Stop button, and an unknown one says so", async () => {
    routes({ status: "SUCCEEDED" }, [started]);
    const { unmount } = renderApp(<ExecutionView machine="orders" execution="run-1" />);
    await screen.findByText("SUCCEEDED");
    expect(screen.queryByRole("button", { name: /Stop/ })).toBeNull();
    unmount();
    mockFetch([["/sfn/ListStateMachines", opOk({ stateMachines: [] })]]);
    renderApp(<ExecutionView machine="orders" execution="ghost" />);
    expect(await screen.findByText("No such execution")).toBeInTheDocument();
  });

  test("an input that is not JSON is shown as text", async () => {
    routes({ status: "SUCCEEDED", input: "plain text", output: "also plain" }, [started]);
    renderApp(<ExecutionView machine="orders" execution="run-1" />);
    expect(await screen.findByText("plain text")).toBeInTheDocument();
    expect(screen.getByText("also plain")).toBeInTheDocument();
  });
});
