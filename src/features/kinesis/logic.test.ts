import assert from "node:assert/strict";

import { test } from "vitest";

import {
  isBusy,
  metricChanges,
  METRICS,
  metricsOf,
  modeOf,
  retentionLabel,
  retentionOp,
  validateRetention,
  validateShardCount,
  validateStreamName,
  validateTag,
} from "./logic";

test("a stream name is 1 to 128 letters, digits, hyphens, underscores and dots", () => {
  assert.equal(validateStreamName("orders.v1_a-b"), null);
  assert.equal(validateStreamName(""), "Enter a name");
  assert.match(validateStreamName("a b")!, /Letters, digits/);
  assert.match(validateStreamName("a".repeat(129))!, /128/);
});

test("the shard count is a whole number from 1 to 200", () => {
  assert.equal(validateShardCount("2"), null);
  for (const bad of ["", "0", "1.5", "-1", "x"]) assert.notEqual(validateShardCount(bad), null, bad);
  assert.match(validateShardCount("201")!, /200/);
});

test("retention is a whole number of hours from 24 to 8760, and raising and lowering are different calls", () => {
  assert.equal(validateRetention("24"), null);
  assert.equal(validateRetention("8760"), null);
  assert.notEqual(validateRetention("23"), null);
  assert.notEqual(validateRetention("8761"), null);
  assert.notEqual(validateRetention("2.5"), null);
  assert.equal(retentionOp(24, 48), "IncreaseStreamRetentionPeriod");
  assert.equal(retentionOp(48, 24), "DecreaseStreamRetentionPeriod");
  assert.equal(retentionLabel(24), "24 hours");
  assert.equal(retentionLabel(168), "7 days");
  assert.equal(retentionLabel(150), "6 days 6 h");
});

test("a stream is busy until it is ACTIVE, and while its status is not known", () => {
  assert.equal(isBusy("ACTIVE"), false);
  for (const s of ["CREATING", "UPDATING", undefined]) assert.equal(isBusy(s), true, String(s));
});

test("metric changes enable what is new and disable what is dropped, and ALL means every metric", () => {
  assert.deepEqual(metricChanges([], ["IncomingBytes"]), { enable: ["IncomingBytes"], disable: [] });
  assert.deepEqual(metricChanges(["IncomingBytes", "OutgoingBytes"], ["OutgoingBytes", "IncomingRecords"]), {
    enable: ["IncomingRecords"],
    disable: ["IncomingBytes"],
  });
  assert.deepEqual(
    metricChanges(["ALL"], ["IncomingBytes"]).disable,
    METRICS.filter((m) => m !== "IncomingBytes"),
  );
  assert.deepEqual(metricChanges(["IncomingBytes"], ["IncomingBytes"]), { enable: [], disable: [] });
});

test("a tag needs a key that is not used, within the limits", () => {
  assert.equal(validateTag("env", "dev", ["team"]), null);
  assert.equal(validateTag("env", "", []), null);
  assert.equal(validateTag(" ", "x", []), "Enter a key");
  assert.match(validateTag("env", "x", ["env"])!, /exists/);
  assert.match(validateTag("k".repeat(129), "", [])!, /128/);
  assert.match(validateTag("k", "v".repeat(257), [])!, /256/);
});

test("the summary says its mode and the metrics that are on", () => {
  assert.equal(modeOf({ StreamModeDetails: { StreamMode: "ON_DEMAND" } }), "on-demand");
  assert.equal(modeOf({}), "provisioned");
  assert.deepEqual(metricsOf({ EnhancedMonitoring: [{ ShardLevelMetrics: ["IncomingBytes"] }] }), ["IncomingBytes"]);
  assert.deepEqual(metricsOf({}), []);
});
