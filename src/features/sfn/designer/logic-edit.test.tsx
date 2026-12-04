import { screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import { mockFetch, opOk, renderApp } from "../../../../tests/support/render";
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
const ROLE = "arn:aws:iam::000000000000:role/r";
const def = (o: object) => JSON.stringify(o, null, 2);
const LINE = def({
  StartAt: "A",
  States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Pass", End: true } },
});

function open(definition = LINE) {
  mockFetch([
    ["/sfn/ListStateMachines", opOk({ stateMachines: [{ name: "m", stateMachineArn: MACHINE }] })],
    [
      "/sfn/DescribeStateMachine",
      opOk({ name: "m", stateMachineArn: MACHINE, type: "STANDARD", roleArn: ROLE, definition }),
    ],
    ["/sfn/ListTagsForResource", opOk({ tags: [] })],
    ["/sfn/ValidateStateMachineDefinition", opOk({ result: "OK", diagnostics: [] })],
    ["/iam/", opOk({})],
  ]);
  renderApp(<Designer machine="m" />);
}
type Out = { StartAt: string; States: Record<string, Record<string, unknown>> };
const codeText = async () => {
  await userEvent.click(screen.getByRole("tab", { name: "Code" }));
  const text = screen.getByRole<HTMLTextAreaElement>("textbox", { name: "State machine definition" }).value;
  await userEvent.click(screen.getByRole("tab", { name: "Design" }));
  return JSON.parse(text) as Out;
};
// a state on the canvas, by the start of its name
const state = async (name: string) =>
  userEvent.click(
    within(await screen.findByTestId("sfn-diagram")).getByRole("button", { name: new RegExp(`^${name} `) }),
  );
const addChoice = async () => {
  open();
  await userEvent.click(await screen.findByRole("button", { name: "Insert a state between A and B" }));
  await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Choice/ }));
};

describe("a Choice", () => {
  test("is added with a rule and two branches, and its rules are edited as comparisons", async () => {
    await addChoice();
    const out = await codeText();
    expect(Object.keys(out.States)).toEqual(["A", "Choice", "Then", "Else", "B"]);
    // it is picked, with its first rule filled in
    expect(screen.getByLabelText("If this value")).toHaveValue("$.value");
    expect(screen.getByLabelText("Condition")).toHaveValue("StringEquals");
    await userEvent.selectOptions(screen.getByLabelText("Condition"), "NumericGreaterThan");
    const value = screen.getByLabelText("Value");
    await userEvent.clear(value);
    await userEvent.type(value, "abc{Enter}");
    expect(screen.getByText(/A number is needed here/)).toBeInTheDocument();
    await userEvent.clear(value);
    await userEvent.type(value, "10{Enter}");
    const variable = screen.getByLabelText("If this value");
    await userEvent.clear(variable);
    await userEvent.type(variable, "$.order.total{Enter}");
    expect((await codeText()).States.Choice).toEqual({
      Type: "Choice",
      Choices: [{ Variable: "$.order.total", NumericGreaterThan: 10, Next: "Then" }],
      Default: "Else",
    });
  });

  test("a rule is added, sent to another state, removed; the default can be none", async () => {
    await addChoice();
    await userEvent.click(screen.getByRole("button", { name: /Add rule/ }));
    expect((await codeText()).States.Choice!.Choices).toHaveLength(2);
    await userEvent.selectOptions(screen.getByLabelText("Then go to", { selector: "#insp-rule-1-next" }), "Else");
    await userEvent.selectOptions(screen.getByLabelText("Otherwise go to"), "");
    let c = (await codeText()).States.Choice as { Choices: { Next: string }[]; Default?: string };
    expect(c.Choices[1]!.Next).toBe("Else");
    expect(c).not.toHaveProperty("Default");
    await userEvent.click(screen.getByRole("button", { name: "Remove rule 2" }));
    c = (await codeText()).States.Choice as typeof c;
    expect(c.Choices).toHaveLength(1);
  });

  test("a rule with And is shown, can be sent elsewhere, and is not rewritten", async () => {
    const rule = {
      And: [
        { Variable: "$.a", BooleanEquals: true },
        { Variable: "$.b", IsPresent: true },
      ],
      Next: "B",
    };
    open(
      def({ StartAt: "C", States: { C: { Type: "Choice", Choices: [rule], Default: "B" }, B: { Type: "Succeed" } } }),
    );
    await state("C");
    expect(screen.getByText(/more than one comparison/)).toBeInTheDocument();
    expect(screen.queryByLabelText("Condition")).toBeNull();
    expect((await codeText()).States.C!.Choices).toEqual([rule]);
  });

  test("the diagram labels each rule with its condition", async () => {
    await addChoice();
    expect(within(screen.getByTestId("sfn-diagram")).getByText(/\$\.value = yes/)).toBeInTheDocument();
  });
});

describe("a Parallel and a Map", () => {
  test("a Parallel is added with two flows drawn under the workflow; a branch is added and removed", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Insert a state between A and B" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Parallel/ }));
    expect(screen.getByRole("region", { name: /Branch 1 of/ })).toBeInTheDocument();
    expect(screen.getByRole("region", { name: /Branch 2 of/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: /Add branch/ }));
    expect(screen.getByRole("region", { name: /Branch 3 of/ })).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Remove branch 1" }));
    expect(((await codeText()).States.Parallel as { Branches: unknown[] }).Branches).toHaveLength(2);
  });

  test("a state is added inside a branch from its own +", async () => {
    open(
      def({
        StartAt: "P",
        States: {
          P: {
            Type: "Parallel",
            End: true,
            Branches: [{ StartAt: "X", States: { X: { Type: "Pass", End: true } } }],
          },
        },
      }),
    );
    await userEvent.click(await screen.findByRole("button", { name: "Insert a state after X" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /Wait/ }));
    const p = (await codeText()).States.P as { Branches: { States: object }[] };
    expect(Object.keys(p.Branches[0]!.States)).toEqual(["X", "Wait"]);
  });

  test("a Map has its items path and concurrency, and its flow under the workflow", async () => {
    open();
    await userEvent.click(await screen.findByRole("button", { name: "Insert a state between A and B" }));
    await userEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: /^Map/ }));
    expect(screen.getByRole("region", { name: /Iterator of/ })).toBeInTheDocument();
    const items = screen.getByLabelText("Items path");
    await userEvent.clear(items);
    await userEvent.type(items, "$.orders{Enter}");
    await userEvent.type(screen.getByLabelText("Items at once"), "3{Enter}");
    expect((await codeText()).States.Map).toMatchObject({ ItemsPath: "$.orders", MaxConcurrency: 3 });
    await userEvent.type(screen.getByLabelText("Items at once"), "x{Enter}");
    expect(screen.getByText(/A whole number, 0 or more/)).toBeInTheDocument();
  });
});
