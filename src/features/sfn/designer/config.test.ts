import assert from "node:assert/strict";

import { test } from "vitest";

import type { Described } from "../machine";
import { configOf, configProblems, createInput, hasChanges, newConfig, savePlan } from "./config";

const ROLE = "arn:aws:iam::000000000000:role/runner";
const described = (o: Partial<Described> = {}): Described => ({
  stateMachineArn: "arn:aws:states:us-east-1:0:stateMachine:m",
  name: "m",
  type: "STANDARD",
  definition: "{}",
  roleArn: ROLE,
  ...o,
});

test("settings are read from the machine, with logging off and no tracing when it says nothing", () => {
  const c = configOf(described(), [{ key: "env", value: "dev" }]);
  assert.deepEqual(c, {
    name: "m",
    type: "STANDARD",
    roleArn: ROLE,
    logging: { level: "OFF", includeExecutionData: false, logGroupArn: "" },
    tracing: false,
    tags: [{ key: "env", value: "dev" }],
  });
  const full = configOf(
    described({
      type: "EXPRESS",
      loggingConfiguration: {
        level: "ERROR",
        includeExecutionData: true,
        destinations: [{ cloudWatchLogsLogGroup: { logGroupArn: "arn:aws:logs:us-east-1:0:log-group:/x:*" } }],
      },
      tracingConfiguration: { enabled: true },
    }),
    [],
  );
  assert.equal(full.type, "EXPRESS");
  assert.deepEqual(full.logging, {
    level: "ERROR",
    includeExecutionData: true,
    logGroupArn: "arn:aws:logs:us-east-1:0:log-group:/x:*",
  });
  assert.equal(full.tracing, true);
});

test("what is wrong with the settings: a name only while it is new, a role, a log group, tags", () => {
  const ok = { ...newConfig(), name: "m", roleArn: ROLE };
  assert.deepEqual(configProblems(ok, { isNew: true }), []);
  assert.match(configProblems(newConfig(), { isNew: true })[0]!, /name is required/);
  // an existing machine's name is not checked: it cannot change
  assert.deepEqual(configProblems({ ...ok, name: "" }, { isNew: false }), []);
  assert.deepEqual(configProblems({ ...ok, roleArn: "" }, { isNew: false }), ["A role is required"]);
  assert.deepEqual(configProblems({ ...ok, roleArn: "runner" }, { isNew: false }), [
    "The role must be an IAM role ARN",
  ]);
  assert.deepEqual(configProblems({ ...ok, logging: { ...ok.logging, level: "ALL" } }, { isNew: false }), [
    "Logging needs a CloudWatch Logs log group ARN",
  ]);
  const tags = (...t: [string, string][]) => ({ ...ok, tags: t.map(([key, value]) => ({ key, value })) });
  assert.deepEqual(configProblems(tags(["", "v"]), { isNew: false }), ["A tag needs a key"]);
  assert.deepEqual(configProblems(tags(["a", "1"], ["a", "2"]), { isNew: false }), ["The tag key “a” is used twice"]);
  assert.match(configProblems(tags(["aws:x", "1"]), { isNew: false })[0]!, /cannot start with aws:/);
  assert.match(configProblems(tags(["k", "v".repeat(257)]), { isNew: false })[0]!, /over 256/);
  assert.match(configProblems(tags(["k".repeat(129), "v"]), { isNew: false })[0]!, /over 128/);
});

test("saving sends only what changed: the definition, the role, logging, tracing", () => {
  const base = configOf(described(), []);
  const was = { config: base, definition: "A" };
  assert.deepEqual(savePlan("arn", was, was), { tagsToAdd: [], tagsToRemove: [] });
  assert.equal(hasChanges(savePlan("arn", was, was)), false);
  assert.deepEqual(savePlan("arn", was, { ...was, definition: "B" }).update, {
    stateMachineArn: "arn",
    definition: "B",
  });
  assert.deepEqual(savePlan("arn", was, { ...was, config: { ...base, roleArn: ` ${ROLE}2 ` } }).update, {
    stateMachineArn: "arn",
    roleArn: `${ROLE}2`,
  });
  assert.deepEqual(savePlan("arn", was, { ...was, config: { ...base, tracing: true } }).update, {
    stateMachineArn: "arn",
    tracingConfiguration: { enabled: true },
  });
  const logged = { ...base, logging: { level: "ALL" as const, includeExecutionData: true, logGroupArn: " arn:g " } };
  assert.deepEqual(savePlan("arn", was, { ...was, config: logged }).update, {
    stateMachineArn: "arn",
    loggingConfiguration: {
      level: "ALL",
      includeExecutionData: true,
      destinations: [{ cloudWatchLogsLogGroup: { logGroupArn: "arn:g" } }],
    },
  });
  // turning logging off drops the destination
  assert.deepEqual(savePlan("arn", { ...was, config: logged }, was).update, {
    stateMachineArn: "arn",
    loggingConfiguration: { level: "OFF", includeExecutionData: false },
  });
  // with logging off, the other logging fields do not count as a change
  const off = { ...base, logging: { level: "OFF" as const, includeExecutionData: true, logGroupArn: "x" } };
  assert.equal(savePlan("arn", was, { ...was, config: off }).update, undefined);
});

test("tags are added, changed and removed by their keys", () => {
  const tags = (...t: [string, string][]) => t.map(([key, value]) => ({ key, value }));
  const was = { config: { ...configOf(described(), tags(["a", "1"], ["b", "2"], ["c", "3"])) }, definition: "A" };
  const plan = savePlan("arn", was, {
    ...was,
    config: { ...was.config, tags: tags(["a", "1"], ["b", "changed"], ["d", "4"]) },
  });
  assert.deepEqual(plan.tagsToAdd, tags(["b", "changed"], ["d", "4"]));
  assert.deepEqual(plan.tagsToRemove, ["c"]);
  assert.equal(plan.update, undefined);
  assert.equal(hasChanges(plan), true);
});

test("a new machine is created with only the settings that were set", () => {
  const c = { ...newConfig(), name: "m", roleArn: ` ${ROLE} ` };
  assert.deepEqual(createInput(c, "{}"), { name: "m", type: "STANDARD", definition: "{}", roleArn: ROLE });
  const all = createInput(
    {
      ...c,
      type: "EXPRESS",
      tracing: true,
      logging: { level: "FATAL", includeExecutionData: false, logGroupArn: "arn:g" },
      tags: [{ key: "env", value: "dev" }],
    },
    "{}",
  );
  assert.deepEqual(all, {
    name: "m",
    type: "EXPRESS",
    definition: "{}",
    roleArn: ROLE,
    loggingConfiguration: {
      level: "FATAL",
      includeExecutionData: false,
      destinations: [{ cloudWatchLogsLogGroup: { logGroupArn: "arn:g" } }],
    },
    tracingConfiguration: { enabled: true },
    tags: [{ key: "env", value: "dev" }],
  });
});
