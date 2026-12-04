import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { test } from "vitest";

import { operations } from "./aws";
import { checkSteps } from "./fixture-check";
import { type FixtureData, fixtureFile, parseFixtureFile } from "./fixture-file";
import { operationInput } from "./schema";

// The fixtures in examples/fixtures are documentation: they have to stay valid for the SDK in this repository.
const dir = join(process.cwd(), "examples", "fixtures");
const fixtureOf = (text: string) => {
  const [fixture] = parseFixtureFile(text) as FixtureData[];
  assert.ok(fixture);
  return fixture;
};
const files = readdirSync(dir).filter((f) => f.endsWith(".fixture.json"));

test("there are example fixtures", () => assert.ok(files.length > 0));

for (const file of files) {
  const text = readFileSync(join(dir, file), "utf8");

  test(`${file} is written the way the console exports it`, () => {
    const fixture = fixtureOf(text);
    assert.equal(fixtureFile(fixture), text);
  });

  test(`${file} has no problems but the steps that send again on every replay`, async () => {
    const fixture = fixtureOf(text);
    const problems = await checkSteps(fixture.steps, {
      operations: (s) => operations(s as never),
      input: (s, o) => operationInput(s as never, o),
    });
    const unexpected = problems.filter((p) => p.level === "error" || !/every replay|again/i.test(p.message));
    assert.deepEqual(unexpected, []);
  });
}

test("the Step Functions showcase machine is a valid definition once its ids are filled in", () => {
  const fixture = fixtureOf(readFileSync(join(dir, "step-functions-showcase.fixture.json"), "utf8"));
  const create = fixture.steps.find((s) => (s as { input?: { name?: string } }).input?.name === "showcase-orders") as {
    input: { definition: string };
  };
  const def = JSON.parse(create.input.definition.replace(/\{\{\w+\}\}/g, "x")) as {
    StartAt: string;
    States: Record<string, { Type: string }>;
  };
  const kinds = new Set(Object.values(def.States).map((s) => s.Type));
  for (const kind of ["Pass", "Wait", "Succeed", "Fail", "Choice", "Parallel", "Map", "Task"])
    assert.ok(kinds.has(kind), `the machine has a ${kind} state`);
  assert.ok(def.States[def.StartAt]);
});
