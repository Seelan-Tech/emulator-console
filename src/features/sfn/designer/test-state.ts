// Testing one state on its own (the emulator's TestState): what to send, and what comes back in plain words. Pure (no
// React, no calls).
import { suggestInput } from "../logic";
import { stateInfo } from "./model";

export type TestResult = {
  status?: string; // SUCCEEDED, FAILED, RETRIABLE, CAUGHT_ERROR
  output?: string;
  nextState?: string;
  error?: string;
  cause?: string;
  inspectionData?: Record<string, unknown>;
};

// The request for one state of the definition as it is now (unsaved changes included). A machine in JSONata mode passes
// that on to the state. undefined when the state is not there.
export function testRequest(
  text: string,
  name: string,
  roleArn: string,
  input: string,
): { definition: string; roleArn?: string; input: string; inspectionLevel: "DEBUG" } | undefined {
  const info = stateInfo(text, name);
  if (!info) return undefined;
  let machine: { QueryLanguage?: unknown } = {};
  try {
    machine = JSON.parse(text) as typeof machine;
  } catch {
    // stateInfo found the state, so the text parsed
  }
  const state =
    machine.QueryLanguage === "JSONata" && !info.state.QueryLanguage
      ? { ...info.state, QueryLanguage: "JSONata" }
      : info.state;
  return {
    definition: JSON.stringify(state),
    ...(roleArn.trim() ? { roleArn: roleArn.trim() } : {}),
    input,
    inspectionLevel: "DEBUG",
  };
}

// What a test of this state starts with as input: what its choices read, else an empty object.
export function testInput(text: string, name: string): string {
  const info = stateInfo(text, name);
  if (!info) return "{}";
  return suggestInput(JSON.stringify({ StartAt: name, States: { [name]: info.state } }));
}

export const STATUS_LOOK: Record<string, { variant: "success" | "destructive" | "warning"; words: string }> = {
  SUCCEEDED: { variant: "success", words: "It worked" },
  FAILED: { variant: "destructive", words: "It failed" },
  RETRIABLE: { variant: "warning", words: "It failed, and a Retry would run it again" },
  CAUGHT_ERROR: { variant: "warning", words: "It failed, and a Catch took the error to the next state" },
};

// The steps the input went through, in order, with the ones this state did not do left out.
const STEPS: [key: string, label: string][] = [
  ["input", "Input"],
  ["afterInputPath", "After the input path"],
  ["afterParameters", "After the parameters"],
  ["result", "Result of the state"],
  ["afterResultSelector", "After the result selector"],
  ["afterResultPath", "After the result path"],
  ["afterOutputPath", "After the output path"],
];
export function inspectionSteps(data: Record<string, unknown> | undefined): { label: string; value: string }[] {
  if (!data) return [];
  return STEPS.flatMap(([key, label]) => (typeof data[key] === "string" ? [{ label, value: data[key] }] : []));
}
