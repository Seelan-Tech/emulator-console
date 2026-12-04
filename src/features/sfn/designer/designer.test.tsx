import { fireEvent, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";

import { callInfo, mockFetch, opFail, opOk, renderApp } from "../../../../tests/support/render";
import { pretty, STATES_TRUST_POLICY, TEMPLATES } from "../logic";
import { Designer } from "./designer";

const push = vi.fn();
const replace = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push, replace }), usePathname: () => "/" }));
vi.mock("next-themes", () => ({ useTheme: () => ({ resolvedTheme: "light" }) }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// CodeMirror cannot be laid out by jsdom; a textarea stands in for it.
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
  push.mockClear();
  replace.mockClear();
});

const ARN = "arn:aws:states:us-east-1:000000000000:stateMachine:orders";
const ROLE = "arn:aws:iam::000000000000:role/runner";
const DEFINITION = JSON.stringify({
  StartAt: "A",
  States: { A: { Type: "Pass", Next: "B" }, B: { Type: "Succeed" } },
});
const TRUSTED = { RoleName: "runner", Arn: ROLE, AssumeRolePolicyDocument: encodeURIComponent(STATES_TRUST_POLICY) };

function routes(
  o: { validate?: unknown; described?: object; tags?: object[]; versions?: object[]; aliases?: object[] } = {},
) {
  return mockFetch([
    ["/sfn/ListStateMachines", opOk({ stateMachines: [{ name: "orders", stateMachineArn: ARN }] })],
    [
      "/sfn/DescribeStateMachine",
      opOk({
        name: "orders",
        stateMachineArn: ARN,
        type: "STANDARD",
        roleArn: ROLE,
        definition: DEFINITION,
        ...o.described,
      }),
    ],
    ["/sfn/ListTagsForResource", opOk({ tags: o.tags ?? [{ key: "env", value: "dev" }] })],
    ["/sfn/ValidateStateMachineDefinition", o.validate ?? opOk({ result: "OK", diagnostics: [] })],
    ["/sfn/ListStateMachineVersions", opOk({ stateMachineVersions: o.versions ?? [] })],
    ["/sfn/ListStateMachineAliases", opOk({ stateMachineAliases: o.aliases ?? [] })],
    [
      "/sfn/DescribeStateMachineAlias",
      opOk({ routingConfiguration: [{ stateMachineVersionArn: `${ARN}:1`, weight: 100 }] }),
    ],
    ["/sfn/UpdateStateMachine", opOk({})],
    ["/sfn/TagResource", opOk({})],
    ["/sfn/UntagResource", opOk({})],
    ["/sfn/CreateStateMachine", opOk({ stateMachineArn: ARN })],
    ["/sfn/PublishStateMachineVersion", opOk({ stateMachineVersionArn: `${ARN}:2` })],
    ["/sfn/CreateStateMachineAlias", opOk({})],
    ["/sfn/DeleteStateMachineAlias", opOk({})],
    ["/iam/GetRole", opOk({ Role: { AssumeRolePolicyDocument: STATES_TRUST_POLICY } })],
    ["/iam/ListRoles", opOk({ Roles: [TRUSTED] })],
    ["/iam/CreateRole", opOk({ Role: { Arn: ROLE } })],
    ["/iam/PutRolePolicy", opOk({})],
  ]);
}
const bodyOf = (fetch: ReturnType<typeof routes>, op: string) => {
  const i = fetch.mock.calls.findIndex((_, n) => callInfo(fetch, n).url.includes(`/${op}`));
  return i < 0 ? undefined : (callInfo(fetch, i).body as Record<string, unknown>);
};
const called = (fetch: ReturnType<typeof routes>, op: string) => bodyOf(fetch, op) !== undefined;
const editor = () => screen.getByRole("textbox", { name: /State machine definition|editor/i });
const toCode = async () => userEvent.click(await screen.findByRole("tab", { name: "Code" }));
const toConfig = async () => userEvent.click(await screen.findByRole("tab", { name: "Config" }));

describe("Designer, an existing machine", () => {
  test("opens on the Design view: the states drawn, and a picked state's settings and definition", async () => {
    routes();
    renderApp(<Designer machine="orders" />);
    const a = await screen.findByRole("button", { name: /^A Pass/ });
    expect(screen.getByText(/Select a state to change it/)).toBeInTheDocument();
    await userEvent.click(a);
    const panel = screen.getByRole("complementary", { name: "State" });
    expect(within(panel).getByRole("heading", { name: "A" })).toBeInTheDocument();
    expect(within(panel).getByLabelText("State name")).toHaveValue("A");
    expect(within(panel).getByLabelText("Next state")).toHaveValue("B");
    await userEvent.click(within(panel).getByRole("tab", { name: "Definition" }));
    expect(within(panel).getByRole("textbox", { name: "State definition" })).toHaveValue(
      JSON.stringify({ Type: "Pass", Next: "B" }, null, 2),
    );
    expect(a).toHaveAttribute("aria-pressed", "true");
  });

  test("an edit in the Code view is unsaved until Save, which sends just the definition; Undo and Redo walk it", async () => {
    const fetch = routes();
    renderApp(<Designer machine="orders" />);
    await toCode();
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    const next = pretty({ StartAt: "A", States: { A: { Type: "Succeed" } } });
    fireEvent.change(editor(), { target: { value: next } });
    expect(screen.getByText("Unsaved changes")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(editor()).toHaveValue(DEFINITION);
    expect(screen.queryByText("Unsaved changes")).toBeNull();
    await userEvent.click(screen.getByRole("button", { name: "Redo" }));
    expect(editor()).toHaveValue(next);
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(called(fetch, "sfn/UpdateStateMachine")).toBe(true));
    expect(bodyOf(fetch, "sfn/UpdateStateMachine")).toEqual({ stateMachineArn: ARN, definition: next });
    // nothing but the definition was sent, and no tag calls were made
    expect(called(fetch, "sfn/TagResource")).toBe(false);
    await waitFor(() => expect(screen.getByRole("button", { name: "Save" })).toBeDisabled());
  });

  test("Discard puts back what was stored", async () => {
    routes();
    renderApp(<Designer machine="orders" />);
    await toCode();
    fireEvent.change(editor(), { target: { value: '{"StartAt":"X"}' } });
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(editor()).toHaveValue(DEFINITION);
  });

  test("the emulator's diagnostics are shown with their line and state, and the state is marked on the canvas", async () => {
    routes({
      validate: opOk({
        result: "FAIL",
        diagnostics: [
          {
            severity: "ERROR",
            code: "MISSING_TRANSITION_TARGET",
            message: "Missing 'Next' target: Nope",
            location: "/States/A/Next",
          },
        ],
      }),
    });
    renderApp(<Designer machine="orders" />);
    await toCode();
    const problems = await screen.findByTestId("designer-problems");
    await waitFor(() => expect(problems).toHaveTextContent("checked by the emulator"), { timeout: 3000 });
    expect(problems).toHaveTextContent("Missing 'Next' target: Nope");
    expect(problems).toHaveTextContent("in A");
    expect(problems).toHaveTextContent(/line \d+/);
    // the state with the problem is marked for a screen reader on the diagram beside the editor
    expect(screen.getByText("(has a problem)")).toBeInTheDocument();
    expect(screen.getByText("1 problem")).toBeInTheDocument();
  });

  test("when the emulator cannot be asked, our own checks stand and say so", async () => {
    routes({ validate: opFail("InternalError", "down", 500) });
    renderApp(<Designer machine="orders" />);
    await toCode();
    fireEvent.change(editor(), {
      target: { value: JSON.stringify({ StartAt: "A", States: { A: { Type: "Pass", Next: "Z" } } }) },
    });
    const problems = await screen.findByTestId("designer-problems");
    await waitFor(() => expect(problems).toHaveTextContent("State “A” goes to “Z”, which is not a state"), {
      timeout: 3000,
    });
    await waitFor(() => expect(problems).toHaveTextContent("checked here"), { timeout: 3000 });
  });

  test("text that is not JSON blocks Save and says why", async () => {
    routes();
    renderApp(<Designer machine="orders" />);
    await toCode();
    fireEvent.change(editor(), { target: { value: "{" } });
    expect(await screen.findByTestId("designer-problems")).toHaveTextContent("Not valid JSON");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
  });

  test("Config: changing the role is saved as the role alone; logging needs a log group first", async () => {
    const fetch = routes();
    renderApp(<Designer machine="orders" />);
    await toConfig();
    expect(await screen.findByDisplayValue("orders")).toHaveAttribute("readonly");
    expect(screen.getByLabelText("Type")).toBeDisabled();
    await userEvent.selectOptions(screen.getByLabelText("Log level"), "ALL");
    expect(screen.getByRole("alert")).toHaveTextContent("Logging needs a CloudWatch Logs log group ARN");
    expect(screen.getByRole("button", { name: "Save" })).toBeDisabled();
    await userEvent.type(screen.getByLabelText("Log group ARN"), "arn:aws:logs:us-east-1:0:log-group:/x:*");
    await userEvent.click(screen.getByRole("switch", { name: "Include execution data" }));
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(called(fetch, "sfn/UpdateStateMachine")).toBe(true));
    expect(bodyOf(fetch, "sfn/UpdateStateMachine")).toEqual({
      stateMachineArn: ARN,
      loggingConfiguration: {
        level: "ALL",
        includeExecutionData: true,
        destinations: [{ cloudWatchLogsLogGroup: { logGroupArn: "arn:aws:logs:us-east-1:0:log-group:/x:*" } }],
      },
    });
  });

  test("Config: tags are added and removed on Save, and the machine itself is not updated for them", async () => {
    const fetch = routes({
      tags: [
        { key: "env", value: "dev" },
        { key: "old", value: "x" },
      ],
    });
    renderApp(<Designer machine="orders" />);
    await toConfig();
    await userEvent.click(await screen.findByRole("button", { name: "Remove tag old" }));
    await userEvent.click(screen.getByRole("button", { name: "Add tag" }));
    await userEvent.type(screen.getByLabelText("Tag 2 key"), "team");
    await userEvent.type(screen.getByLabelText("Tag 2 value"), "core");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    await waitFor(() => expect(called(fetch, "sfn/UntagResource")).toBe(true));
    expect(bodyOf(fetch, "sfn/TagResource")).toEqual({ resourceArn: ARN, tags: [{ key: "team", value: "core" }] });
    expect(bodyOf(fetch, "sfn/UntagResource")).toEqual({ resourceArn: ARN, tagKeys: ["old"] });
    expect(called(fetch, "sfn/UpdateStateMachine")).toBe(false);
  });

  test("Config: a role that Step Functions cannot assume is marked", async () => {
    routes();
    mockFetch([
      ["/sfn/ListStateMachines", opOk({ stateMachines: [{ name: "orders", stateMachineArn: ARN }] })],
      [
        "/sfn/DescribeStateMachine",
        opOk({ name: "orders", stateMachineArn: ARN, roleArn: ROLE, definition: DEFINITION }),
      ],
      ["/sfn/ListTagsForResource", opOk({ tags: [] })],
      ["/sfn/ValidateStateMachineDefinition", opOk({ result: "OK", diagnostics: [] })],
      ["/sfn/ListStateMachineVersions", opOk({ stateMachineVersions: [] })],
      ["/sfn/ListStateMachineAliases", opOk({ stateMachineAliases: [] })],
      [
        "/iam/GetRole",
        opOk({
          Role: {
            AssumeRolePolicyDocument: JSON.stringify({
              Statement: [{ Effect: "Allow", Principal: { Service: "lambda.amazonaws.com" } }],
            }),
          },
        }),
      ],
      ["/iam/ListRoles", opOk({ Roles: [] })],
    ]);
    renderApp(<Designer machine="orders" />);
    await toConfig();
    expect(await screen.findByText("Step Functions cannot assume it")).toBeInTheDocument();
  });

  test("Versions: publishing waits for a save, then publishes; an alias points at a version", async () => {
    const fetch = routes({
      versions: [{ stateMachineVersionArn: `${ARN}:1` }],
      aliases: [{ stateMachineAliasArn: `${ARN}:live` }],
    });
    renderApp(<Designer machine="orders" />);
    await toCode();
    fireEvent.change(editor(), { target: { value: pretty({ StartAt: "A", States: { A: { Type: "Succeed" } } }) } });
    await toConfig();
    expect(await screen.findByText(/Save first: a version is made from what is stored/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Publish version" })).toBeDisabled();
    await userEvent.click(screen.getByRole("button", { name: "Discard" }));
    expect(screen.queryByText(/Save first/)).toBeNull();
    // listed
    expect((await screen.findAllByText("version 1", { exact: false })).length).toBeGreaterThan(0);
    expect(within(await screen.findByRole("list", { name: "Aliases" })).getByText("live")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Publish version" }));
    await waitFor(() => expect(called(fetch, "sfn/PublishStateMachineVersion")).toBe(true));
    expect(bodyOf(fetch, "sfn/PublishStateMachineVersion")).toEqual({ stateMachineArn: ARN });
    await userEvent.type(screen.getByLabelText("Alias name"), "beta");
    await userEvent.click(screen.getByRole("button", { name: "Create alias" }));
    await waitFor(() => expect(called(fetch, "sfn/CreateStateMachineAlias")).toBe(true));
    expect(bodyOf(fetch, "sfn/CreateStateMachineAlias")).toEqual({
      name: "beta",
      routingConfiguration: [{ stateMachineVersionArn: `${ARN}:1`, weight: 100 }],
    });
  });

  test("a machine that does not exist says so", async () => {
    mockFetch([["/sfn/ListStateMachines", opOk({ stateMachines: [] })]]);
    renderApp(<Designer machine="ghost" />);
    expect(await screen.findByText("No such state machine")).toBeInTheDocument();
  });
});

describe("Designer, a new machine", () => {
  test("starts on the Code view with the first template, and Create needs a name and a role", async () => {
    const fetch = routes();
    renderApp(<Designer />);
    expect(await screen.findByRole("heading", { name: "New state machine" })).toBeInTheDocument();
    expect(editor()).toHaveValue(pretty(TEMPLATES[0]!.definition));
    expect(screen.getByRole("button", { name: "Create" })).toBeDisabled();
    await toConfig();
    expect(screen.getByRole("alert")).toHaveTextContent("A state machine name is required");
    await userEvent.type(screen.getByLabelText("Name"), "fresh");
    await userEvent.selectOptions(screen.getByLabelText("Type"), "EXPRESS");
    await userEvent.selectOptions(
      await screen.findByRole("combobox", { name: "Pick a role Step Functions can use" }),
      ROLE,
    );
    await userEvent.click(screen.getByRole("button", { name: "Add tag" }));
    await userEvent.type(screen.getByLabelText("Tag 1 key"), "env");
    await userEvent.type(screen.getByLabelText("Tag 1 value"), "dev");
    await userEvent.click(screen.getByRole("button", { name: "Create" }));
    await waitFor(() => expect(called(fetch, "sfn/CreateStateMachine")).toBe(true));
    expect(bodyOf(fetch, "sfn/CreateStateMachine")).toEqual({
      name: "fresh",
      type: "EXPRESS",
      definition: pretty(TEMPLATES[0]!.definition),
      roleArn: ROLE,
      tags: [{ key: "env", value: "dev" }],
    });
    await waitFor(() => expect(replace).toHaveBeenCalledWith("/t/t1/sfn-designer/fresh"));
  });

  test("a template can replace the definition, and that is one step to undo", async () => {
    routes();
    renderApp(<Designer />);
    await userEvent.selectOptions(await screen.findByLabelText("Start from"), "sqs");
    expect(editor()).toHaveValue(pretty(TEMPLATES.find((t) => t.id === "sqs")!.definition));
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(editor()).toHaveValue(pretty(TEMPLATES[0]!.definition));
  });

  test("Create a role from the Config view fills the role in", async () => {
    const fetch = routes();
    renderApp(<Designer />);
    await toConfig();
    await userEvent.type(screen.getByLabelText("Name"), "demo");
    await userEvent.click(screen.getByRole("button", { name: "Create a role" }));
    await waitFor(() => expect(screen.getByLabelText("Role ARN")).toHaveValue(ROLE));
    expect(bodyOf(fetch, "iam/CreateRole")).toMatchObject({ RoleName: "demo-role" });
    expect(bodyOf(fetch, "iam/PutRolePolicy")).toMatchObject({
      RoleName: "demo-role",
      PolicyName: "task-integrations",
    });
  });
});
