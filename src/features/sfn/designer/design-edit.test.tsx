import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "sonner";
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
afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(toast.error).mockClear();
});

const ARN = "arn:aws:states:us-east-1:000000000000:stateMachine:m";
const ROLE = "arn:aws:iam::000000000000:role/r";
const def = (o: object) => JSON.stringify(o, null, 2);
const CHAIN = def({
  StartAt: "A",
  States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Wait", Seconds: 3, End: true } },
});

function open(definition = CHAIN) {
  mockFetch([
    ["/sfn/ListStateMachines", opOk({ stateMachines: [{ name: "m", stateMachineArn: ARN }] })],
    [
      "/sfn/DescribeStateMachine",
      opOk({ name: "m", stateMachineArn: ARN, type: "STANDARD", roleArn: ROLE, definition }),
    ],
    ["/sfn/ListTagsForResource", opOk({ tags: [] })],
    ["/sfn/ValidateStateMachineDefinition", opOk({ result: "OK", diagnostics: [] })],
    ["/iam/GetRole", opOk({ Role: {} })],
    ["/iam/ListRoles", opOk({ Roles: [] })],
  ]);
  return renderApp(<Designer machine="m" />);
}
// the definition as the Code view shows it now
const codeText = async () => {
  await userEvent.click(screen.getByRole("tab", { name: "Code" }));
  const text = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "State machine definition" }).value;
  await userEvent.click(screen.getByRole("tab", { name: "Design" }));
  return JSON.parse(text) as { StartAt: string; States: Record<string, Record<string, unknown>> };
};
const marker = (name: string | RegExp) => screen.findByRole("button", { name });

describe("adding a state", () => {
  test("a click on a + opens a choice, and the state goes on that line and is picked; Undo takes it away", async () => {
    open();
    await userEvent.click(await marker("Insert a state between A and B"));
    const dialog = await screen.findByRole("dialog");
    await userEvent.click(within(dialog).getByRole("button", { name: /Wait/ }));
    const out = await codeText();
    expect(Object.keys(out.States)).toEqual(["A", "Wait", "B"]);
    expect(out.States.A).toEqual({ Type: "Pass", Next: "Wait" });
    expect(out.States.Wait).toEqual({ Type: "Wait", Seconds: 5, Next: "B" });
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    // the new state is the picked one
    expect(screen.getByLabelText("State name")).toHaveValue("Wait");
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(Object.keys((await codeText()).States)).toEqual(["A", "B"]);
  });

  test("Succeed and Fail cannot go in the middle of a line, and the dialog says so", async () => {
    open();
    await userEvent.click(await marker("Insert a state between A and B"));
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("button", { name: /Succeed/ })).toBeDisabled();
    expect(within(dialog).getByRole("button", { name: /Fail/ })).toBeDisabled();
    expect(within(dialog).getAllByText(/add it after the last state/).length).toBe(2);
    expect(within(dialog).getByRole("button", { name: /Pass/ })).toBeEnabled();
  });

  test("after a state that ends the workflow any kind can be added, and the new one takes over the end", async () => {
    open();
    await userEvent.click(await marker("Insert a state after B"));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Succeed/ }));
    const out = await codeText();
    expect(out.States.B).toEqual({ Type: "Wait", Seconds: 3, Next: "Succeed" });
    expect(out.States.Succeed).toEqual({ Type: "Succeed" });
  });

  test("a state picked up in the palette is placed by the next + clicked; Escape puts it down", async () => {
    open();
    const pass = await screen.findByRole("button", { name: "Pass", pressed: false });
    await userEvent.click(pass);
    expect(pass).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByText(/Click a \+ to add Pass\./)).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    expect(pass).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(pass);
    await userEvent.click(await marker("Insert a state at the start, before A"));
    expect(pass).toHaveAttribute("aria-pressed", "false"); // put down once placed
    const out = await codeText();
    expect(out.StartAt).toBe("Pass");
    expect(out.States.Pass).toEqual({ Type: "Pass", Next: "A" });
  });

  test("a state dragged from the palette and dropped on a + is placed there", async () => {
    open();
    const target = await marker("Insert a state between A and B");
    const dataTransfer = { getData: (type: string) => (type === "text/plain" ? "Pass" : ""), setData: vi.fn() };
    fireEvent.drop(target, { dataTransfer });
    const out = await codeText();
    expect(Object.keys(out.States)).toEqual(["A", "Pass", "B"]);
    // something that is not a kind of state is ignored
    fireEvent.drop(await marker("Insert a state between A and Pass"), {
      dataTransfer: { getData: () => "Nonsense", setData: vi.fn() },
    });
    expect(Object.keys((await codeText()).States)).toEqual(["A", "Pass", "B"]);
  });

  test("a drop that cannot be placed says why and changes nothing", async () => {
    open();
    fireEvent.drop(await marker("Insert a state between A and B"), {
      dataTransfer: { getData: (t: string) => (t === "text/plain" ? "Fail" : ""), setData: vi.fn() },
    });
    expect(toast.error).toHaveBeenCalledWith(expect.stringMatching(/Fail ends the workflow/));
    expect(Object.keys((await codeText()).States)).toEqual(["A", "B"]);
  });
});

describe("the inspector", () => {
  test("renaming a state changes the name and every place it is used, and keeps the state picked", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: /^B Wait/ }));
    const name = screen.getByLabelText("State name");
    await userEvent.clear(name);
    await userEvent.type(name, "Pause{Enter}");
    const out = await codeText();
    expect(Object.keys(out.States)).toEqual(["A", "Pause"]);
    expect(out.States.A!.Next).toBe("Pause");
    expect(screen.getByLabelText("State name")).toHaveValue("Pause");
  });

  test("a name that is taken says so and changes nothing", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: /^B Wait/ }));
    const name = screen.getByLabelText("State name");
    await userEvent.clear(name);
    await userEvent.type(name, "A{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("There is already a state called “A”");
    expect(Object.keys((await codeText()).States)).toEqual(["A", "B"]);
  });

  test("deleting a state joins the line up; the only state cannot be deleted", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: /^A Pass/ }));
    await userEvent.click(screen.getByRole("button", { name: "Delete state A" }));
    const out = await codeText();
    expect(out.StartAt).toBe("B");
    expect(Object.keys(out.States)).toEqual(["B"]);
    await userEvent.click(await screen.findByRole("button", { name: /^B Wait/ }));
    await userEvent.click(screen.getByRole("button", { name: "Delete state B" }));
    expect(toast.error).toHaveBeenCalledWith("A flow needs at least one state");
    expect(Object.keys((await codeText()).States)).toEqual(["B"]);
  });

  test("the next state is chosen from the others, or the end of the workflow", async () => {
    open(
      def({
        StartAt: "A",
        States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Pass", End: true }, C: { Type: "Succeed" } },
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: /^A Pass/ }));
    const next = screen.getByLabelText("Next state");
    expect(
      within(next)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["End of workflow", "B", "C"]);
    await userEvent.selectOptions(next, "C");
    expect((await codeText()).States.A).toEqual({ Type: "Pass", Next: "C" });
    await userEvent.selectOptions(screen.getByLabelText("Next state"), "");
    expect((await codeText()).States.A).toEqual({ Type: "Pass", End: true });
  });

  test("a Wait is set in seconds, or by a timestamp or a path, with each value checked", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: /^B Wait/ }));
    const seconds = screen.getByLabelText("Seconds");
    await userEvent.clear(seconds);
    await userEvent.type(seconds, "x{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("whole number");
    await userEvent.clear(seconds);
    await userEvent.type(seconds, "30{Enter}");
    expect((await codeText()).States.B).toEqual({ Type: "Wait", Seconds: 30, End: true });
    await userEvent.selectOptions(screen.getByLabelText("Wait"), "SecondsPath");
    expect((await codeText()).States.B).toEqual({ Type: "Wait", SecondsPath: "$.seconds", End: true });
    const path = screen.getByLabelText("Seconds from the input");
    await userEvent.clear(path);
    await userEvent.type(path, "nope{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("A path starts with $");
    await userEvent.clear(path);
    await userEvent.type(path, "$.delay{Enter}");
    expect((await codeText()).States.B).toEqual({ Type: "Wait", SecondsPath: "$.delay", End: true });
  });

  test("a Fail has an error and a cause; a Pass has a result", async () => {
    open(def({ StartAt: "P", States: { P: { Type: "Pass", Next: "F" }, F: { Type: "Fail" } } }));
    await userEvent.click(await screen.findByRole("button", { name: /^F Fail/ }));
    await userEvent.type(screen.getByLabelText("Error"), "Boom{Enter}");
    await userEvent.type(screen.getByLabelText("Cause"), "it broke{Enter}");
    expect((await codeText()).States.F).toEqual({ Type: "Fail", Error: "Boom", Cause: "it broke" });
    await userEvent.click(await screen.findByRole("button", { name: /^P Pass/ }));
    const result = screen.getByRole("textbox", { name: "Result" });
    fireEvent.change(result, { target: { value: '{"a": [1, 2]}' } });
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect((await codeText()).States.P).toEqual({ Type: "Pass", Next: "F", Result: { a: [1, 2] } });
  });

  test("Input and Output carry the path fields, which accept a path, null, or nothing", async () => {
    open(def({ StartAt: "A", States: { A: { Type: "Pass", End: true } } }));
    await userEvent.click(await screen.findByRole("button", { name: /^A Pass/ }));
    await userEvent.click(screen.getByRole("tab", { name: "Input" }));
    const input = screen.getByLabelText("Input path");
    await userEvent.type(input, "x{Enter}");
    expect(await screen.findByRole("alert")).toHaveTextContent("A path starts with $");
    await userEvent.clear(input);
    await userEvent.type(input, "$.order{Enter}");
    await userEvent.click(screen.getByRole("tab", { name: "Output" }));
    await userEvent.type(screen.getByLabelText("Result path"), "null{Enter}");
    const out = await codeText();
    expect(out.States.A).toEqual({ Type: "Pass", End: true, InputPath: "$.order", ResultPath: null });
  });

  test("the Definition tab replaces the state with the JSON given, and refuses what is not a state", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: /^A Pass/ }));
    await userEvent.click(screen.getByRole("tab", { name: "Definition" }));
    const editor = screen.getByRole("textbox", { name: "State definition" });
    fireEvent.change(editor, { target: { value: '{"Next": "B"}' } });
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("A state needs a Type");
    fireEvent.change(editor, { target: { value: '{"Type":"Pass","Next":"B","Anything":{"goes":true}}' } });
    await userEvent.click(screen.getByRole("button", { name: "Apply" }));
    expect((await codeText()).States.A).toEqual({ Type: "Pass", Next: "B", Anything: { goes: true } });
  });

  test("a state in JSONata mode has only its Definition", async () => {
    open(def({ QueryLanguage: "JSONata", StartAt: "A", States: { A: { Type: "Pass", End: true } } }));
    await userEvent.click(await screen.findByRole("button", { name: /^A Pass/ }));
    expect(screen.getByText(/uses JSONata/)).toBeInTheDocument();
    expect(screen.queryByRole("tab", { name: "Input" })).toBeNull();
    expect(screen.getByRole("tab", { name: "Definition" })).toHaveAttribute("aria-selected", "true");
  });

  test("a state inside a Parallel is edited like any other, and the machine's other fields are never lost by an edit", async () => {
    open(
      def({
        Comment: "keep me",
        TimeoutSeconds: 60,
        StartAt: "P",
        States: {
          P: {
            Type: "Parallel",
            Branches: [{ StartAt: "X", States: { X: { Type: "Pass", Comment: "inner", End: true } } }],
            End: true,
          },
        },
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: /^X Pass/ }));
    const name = screen.getByLabelText("State name");
    expect(name).toHaveValue("X");
    await userEvent.clear(name);
    await userEvent.type(name, "Inner{Enter}");
    await userEvent.click(await marker("Insert a state after Inner"));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Wait/ }));
    const out = await codeText();
    expect(out).toMatchObject({ Comment: "keep me", TimeoutSeconds: 60 });
    expect((out.States.P as { Branches: unknown[] }).Branches).toEqual([
      {
        StartAt: "Inner",
        States: {
          Inner: { Type: "Pass", Comment: "inner", Next: "Wait" },
          Wait: { Type: "Wait", Seconds: 5, End: true },
        },
      },
    ]);
  });

  test("an edit from the canvas is saved like any other", async () => {
    const fetch = mockFetch([
      ["/sfn/ListStateMachines", opOk({ stateMachines: [{ name: "m", stateMachineArn: ARN }] })],
      ["/sfn/DescribeStateMachine", opOk({ name: "m", stateMachineArn: ARN, roleArn: ROLE, definition: CHAIN })],
      ["/sfn/ListTagsForResource", opOk({ tags: [] })],
      ["/sfn/ValidateStateMachineDefinition", opOk({ result: "OK", diagnostics: [] })],
      ["/sfn/UpdateStateMachine", opOk({})],
      ["/iam/GetRole", opOk({ Role: {} })],
      ["/iam/ListRoles", opOk({ Roles: [] })],
    ]);
    renderApp(<Designer machine="m" />);
    await userEvent.click(await marker("Insert a state between A and B"));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Pass/ }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() =>
      expect(fetch.mock.calls.some((_, i) => callInfo(fetch, i).url.includes("/sfn/UpdateStateMachine"))).toBe(true),
    );
    const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes("/sfn/UpdateStateMachine"));
    const sent = callInfo(fetch, i).body as { stateMachineArn: string; definition: string };
    expect(Object.keys(JSON.parse(sent.definition).States)).toEqual(["A", "Pass", "B"]);
  });
});
