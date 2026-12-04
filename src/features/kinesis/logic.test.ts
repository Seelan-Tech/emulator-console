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

test("a stream is busy until it is ACTIVE (also while it is being deleted), and while its status is not known", () => {
  assert.equal(isBusy("ACTIVE"), false);
  for (const s of ["CREATING", "UPDATING", "DELETING", undefined]) assert.equal(isBusy(s), true, String(s));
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

import { consumerBusy, shardLimits, validateConsumerName, validateShardTarget } from "./logic";

test("a consumer name is 1 to 128 letters, digits, hyphens, underscores and dots", () => {
  assert.equal(validateConsumerName("fan-out_1.a"), null);
  assert.equal(validateConsumerName(""), "Enter a name");
  assert.match(validateConsumerName("a b")!, /Letters, digits/);
  assert.match(validateConsumerName("a".repeat(129))!, /128/);
});

test("a consumer is busy while it is being created or deleted", () => {
  assert.equal(consumerBusy({ ConsumerStatus: "ACTIVE" }), false);
  assert.equal(consumerBusy({ ConsumerStatus: "CREATING" }), true);
  assert.equal(consumerBusy({ ConsumerStatus: "DELETING" }), true);
});

test("one change can double the open shards or halve them, rounded up", () => {
  assert.deepEqual(shardLimits(1), { min: 1, max: 2 });
  assert.deepEqual(shardLimits(3), { min: 2, max: 6 });
  assert.deepEqual(shardLimits(4), { min: 2, max: 8 });
  assert.equal(validateShardTarget("4", 2), null);
  assert.equal(validateShardTarget("1", 2), null);
  assert.equal(validateShardTarget("2", 2), "The stream has 2 open shards already");
  assert.equal(validateShardTarget("1", 1), "The stream has 1 open shard already");
  assert.match(validateShardTarget("5", 2)!, /double the shards: up to 4/);
  assert.match(validateShardTarget("1", 4)!, /halve the shards: down to 2/);
  assert.equal(validateShardTarget("2.5", 2), "Use a whole number");
  assert.equal(validateShardTarget("", 2), "Use a whole number");
});
