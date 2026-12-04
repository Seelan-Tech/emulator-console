import { describe, expect, test } from "vitest";

import { inspectionSteps, STATUS_LOOK, testInput, testRequest } from "./test-state";

const text = JSON.stringify({
  StartAt: "P",
  States: {
    P: {
      Type: "Parallel",
      End: true,
      Branches: [
        {
          StartAt: "Check",
          States: {
            Check: { Type: "Choice", Choices: [{ Variable: "$.n", NumericEquals: 1, Next: "X" }], Default: "X" },
            X: { Type: "Succeed" },
          },
        },
      ],
    },
  },
});

describe("testing a state", () => {
  test("the request is the one state, the role and the input, asking for the steps", () => {
    const r = testRequest(text, "X", " arn:aws:iam::0:role/r ", '{"a":1}')!;
    expect(JSON.parse(r.definition)).toEqual({ Type: "Succeed" });
    expect(r).toMatchObject({ roleArn: "arn:aws:iam::0:role/r", input: '{"a":1}', inspectionLevel: "DEBUG" });
    expect(testRequest(text, "Nope", "", "{}")).toBeUndefined();
    expect(testRequest(text, "X", "", "{}")).not.toHaveProperty("roleArn");
  });

  test("a machine in JSONata mode passes that to the state, unless the state says its own", () => {
    const j = JSON.stringify({
      QueryLanguage: "JSONata",
      StartAt: "A",
      States: { A: { Type: "Pass", End: true }, B: { Type: "Pass", QueryLanguage: "JSONPath", End: true } },
    });
    expect(JSON.parse(testRequest(j, "A", "", "{}")!.definition)).toMatchObject({ QueryLanguage: "JSONata" });
    expect(JSON.parse(testRequest(j, "B", "", "{}")!.definition)).toMatchObject({ QueryLanguage: "JSONPath" });
  });

  test("the input starts with what the state's choices read", () => {
    expect(JSON.parse(testInput(text, "Check"))).toHaveProperty("n");
    expect(testInput(text, "X")).toBe("{}");
    expect(testInput(text, "Nope")).toBe("{}");
  });

  test("the steps come in order and leave out what the state did not do", () => {
    expect(
      inspectionSteps({ afterInputPath: "{}", input: "{}", result: '"hi"', afterResultPath: '"hi"', other: 1 }).map(
        (s) => s.label,
      ),
    ).toEqual(["Input", "After the input path", "Result of the state", "After the result path"]);
    expect(inspectionSteps(undefined)).toEqual([]);
  });

  test("every status the emulator answers with has words", () => {
    for (const s of ["SUCCEEDED", "FAILED", "RETRIABLE", "CAUGHT_ERROR"]) expect(STATUS_LOOK[s]?.words).toBeTruthy();
  });
});
