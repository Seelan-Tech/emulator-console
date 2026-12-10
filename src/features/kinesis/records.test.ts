import assert from "node:assert/strict";

import { test } from "vitest";

import {
  childrenOf,
  decodeData,
  encodeData,
  fromBase64,
  hashShare,
  isOpen,
  iteratorInput,
  putPlan,
  retryThrottled,
  sortShards,
  THROTTLE_DELAYS,
  toBase64,
  validateCopies,
  validateHashKey,
  validateLimit,
  validatePartitionKey,
} from "./records";

test("data typed as text, JSON or base64 becomes the bytes to send", () => {
  assert.deepEqual(encodeData("hi", "text"), { base64: "aGk=", bytes: 2 });
  assert.deepEqual(encodeData('{"n":1}', "json"), { base64: "eyJuIjoxfQ==", bytes: 7 });
  assert.deepEqual(encodeData("aGk=", "base64"), { base64: "aGk=", bytes: 2 });
  assert.deepEqual(encodeData(" aG\nk= ", "base64"), { base64: "aGk=", bytes: 2 });
  assert.deepEqual(encodeData("é", "text"), { base64: toBase64(new Uint8Array([0xc3, 0xa9])), bytes: 2 });
});

test("data that cannot be sent says why", () => {
  assert.deepEqual(encodeData("", "text"), { error: "Enter the data" });
  assert.match((encodeData("{nope", "json") as { error: string }).error, /not valid JSON/);
  assert.deepEqual(encodeData("not base64!", "base64"), { error: "This is not valid base64" });
  assert.deepEqual(encodeData("abc", "base64"), { error: "This is not valid base64" });
  assert.deepEqual(encodeData("x".repeat(1024 * 1024 + 1), "text"), { error: "A record is at most 1 MiB" });
});

test("record data is shown as JSON, text, or binary", () => {
  assert.deepEqual(decodeData("eyJuIjoxfQ=="), { kind: "json", text: '{\n  "n": 1\n}', bytes: 7 });
  assert.deepEqual(decodeData("aGk="), { kind: "text", text: "hi", bytes: 2 });
  assert.deepEqual(decodeData(toBase64(new TextEncoder().encode("a\nb\tc"))).kind, "text");
  // a number or a quoted string is valid JSON but reads better as it was typed
  assert.equal(decodeData(toBase64(new TextEncoder().encode("42"))).kind, "text");
  assert.deepEqual(decodeData("//4A"), { kind: "binary", text: "//4A", bytes: 3 });
  assert.deepEqual(decodeData(""), { kind: "text", text: "", bytes: 0 });
  assert.deepEqual([...fromBase64("//4A")], [255, 254, 0]);
});

test("partition keys, hash keys, copies and limits are checked", () => {
  assert.equal(validatePartitionKey("user-1"), null);
  assert.equal(validatePartitionKey(""), "Enter a partition key");
  assert.match(validatePartitionKey("é".repeat(129))!, /256 bytes/);
  assert.equal(validateHashKey(""), null);
  assert.equal(validateHashKey("0"), null);
  assert.equal(validateHashKey("340282366920938463463374607431768211455"), null);
  assert.match(validateHashKey("340282366920938463463374607431768211456")!, /At most/);
  assert.equal(validateHashKey("-1"), "Use a whole number");
  assert.equal(validateCopies("1", 10), null);
  assert.equal(validateCopies("500", 10), null);
  assert.match(validateCopies("501", 10)!, /Between 1 and 500/);
  assert.match(validateCopies("0", 10)!, /Between 1 and 500/);
  assert.match(validateCopies("10", 1024 * 1024)!, /5 MiB/);
  assert.equal(validateLimit("10"), null);
  assert.match(validateLimit("1001")!, /1000/);
  assert.equal(validateLimit("x"), "Use a whole number");
});

test("one copy is a PutRecord, more are a PutRecords batch, and spreading numbers the partition keys", () => {
  const one = putPlan({ stream: "s", key: "k", base64: "aGk=", copies: 1, spread: false });
  assert.deepEqual(one, {
    op: "PutRecord",
    input: { StreamName: "s", PartitionKey: "k", Data: { $base64: "aGk=" } },
  });
  const many = putPlan({ stream: "s", key: "k", base64: "aGk=", copies: 3, spread: true, hashKey: " 5 " });
  assert.equal(many.op, "PutRecords");
  assert.deepEqual(
    (many.input as unknown as { Records: { PartitionKey: string; ExplicitHashKey: string }[] }).Records.map((r) => [
      r.PartitionKey,
      r.ExplicitHashKey,
    ]),
    [
      ["k-1", "5"],
      ["k-2", "5"],
      ["k-3", "5"],
    ],
  );
  const same = putPlan({ stream: "s", key: "k", base64: "aGk=", copies: 2, spread: false });
  assert.deepEqual(
    (same.input as unknown as { Records: { PartitionKey: string }[] }).Records.map((r) => r.PartitionKey),
    ["k", "k"],
  );
});

test("the shard iterator request matches the starting point", () => {
  const at = (s: Parameters<typeof iteratorInput>[2]) => iteratorInput("s", "shardId-0", s);
  assert.deepEqual(at({ type: "TRIM_HORIZON" }), {
    input: { StreamName: "s", ShardId: "shardId-0", ShardIteratorType: "TRIM_HORIZON" },
  });
  assert.deepEqual(at({ type: "AT_SEQUENCE_NUMBER", sequence: " 123 " }), {
    input: {
      StreamName: "s",
      ShardId: "shardId-0",
      ShardIteratorType: "AT_SEQUENCE_NUMBER",
      StartingSequenceNumber: "123",
    },
  });
  assert.deepEqual(at({ type: "AT_SEQUENCE_NUMBER", sequence: "12x" }), { error: "A sequence number is digits only" });
  assert.deepEqual(at({ type: "AT_TIMESTAMP", time: "2026-12-04T10:00:00Z" }), {
    input: {
      StreamName: "s",
      ShardId: "shardId-0",
      ShardIteratorType: "AT_TIMESTAMP",
      Timestamp: "2026-12-04T10:00:00.000Z",
    },
  });
  assert.deepEqual(at({ type: "AT_TIMESTAMP", time: "" }), { error: "Enter a date and time" });
  assert.deepEqual(at({ type: "AT_TIMESTAMP", time: "soon" }), { error: "Enter a date and time" });
});

test("shards: closed ones have an end, children are found from their parents, hash ranges are shares of the space", () => {
  const shards = [
    {
      ShardId: "shardId-000000000002",
      ParentShardId: "shardId-000000000000",
      SequenceNumberRange: { StartingSequenceNumber: "3" },
    },
    {
      ShardId: "shardId-000000000000",
      SequenceNumberRange: { StartingSequenceNumber: "1", EndingSequenceNumber: "9" },
    },
    { ShardId: "shardId-000000000001", SequenceNumberRange: { StartingSequenceNumber: "2" } },
  ];
  assert.equal(isOpen(shards[0]!), true);
  assert.equal(isOpen(shards[1]!), false);
  assert.deepEqual(childrenOf(shards, "shardId-000000000000"), ["shardId-000000000002"]);
  assert.deepEqual(childrenOf(shards, "shardId-000000000001"), []);
  assert.deepEqual(
    sortShards(shards).map((s) => s.ShardId),
    ["shardId-000000000001", "shardId-000000000002", "shardId-000000000000"],
  );
  assert.equal(
    hashShare({
      ShardId: "a",
      HashKeyRange: { StartingHashKey: "0", EndingHashKey: "170141183460469231731687303715884105727" },
    }),
    "0% – 50%",
  );
  assert.equal(
    hashShare({
      ShardId: "b",
      HashKeyRange: {
        StartingHashKey: "170141183460469231731687303715884105728",
        EndingHashKey: "340282366920938463463374607431768211455",
      },
    }),
    "50% – 100%",
  );
  assert.equal(hashShare({ ShardId: "c" }), "–");
});

const throttled = Object.assign(new Error("Rate exceeded"), { awsName: "ProvisionedThroughputExceededException" });

test("a throttled call waits longer each time and returns the first success", async () => {
  const waits: number[] = [];
  let tries = 0;
  const out = await retryThrottled(
    async () => {
      if (++tries < 3) throw throttled;
      return "ok";
    },
    async (ms) => waits.push(ms),
  );
  assert.equal(out, "ok");
  assert.deepEqual(waits, THROTTLE_DELAYS.slice(0, 2));
});

test("it gives up after the last wait, and does not retry any other error", async () => {
  let tries = 0;
  const run = (e: Error) =>
    retryThrottled(
      async () => {
        tries++;
        throw e;
      },
      async () => {},
    );
  await assert.rejects(run(throttled), /Rate exceeded/);
  assert.equal(tries, THROTTLE_DELAYS.length + 1);
  tries = 0;
  await assert.rejects(run(new Error("boom")), /boom/);
  assert.equal(tries, 1);
});
