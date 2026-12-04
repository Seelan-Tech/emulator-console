import assert from "node:assert/strict";

import { test } from "vitest";

import { operations, run, serviceNames } from "./aws";

test("operation lists contain real operations only", async () => {
  for (const svc of serviceNames) {
    const ops = await operations(svc);
    assert.ok(ops.length > 0, svc);
    assert.ok(
      ops.every((o) => /^[A-Z][A-Za-z0-9]+$/.test(o)),
      `${svc}: ${ops.filter((o) => !/^[A-Z][A-Za-z0-9]+$/.test(o)).join(", ")}`,
    );
  }
  assert.ok((await operations("s3")).includes("PutObject"));
  assert.ok(!(await operations("s3")).includes("$"));
});

test("a call that the SDK would send to a prefixed host (Step Functions TestState) goes to the emulator's own", async () => {
  const { createServer } = await import("node:http");
  const hosts: string[] = [];
  const server = createServer((req, res) => {
    hosts.push(req.headers.host ?? "");
    res.setHeader("content-type", "application/x-amz-json-1.0");
    res.end(JSON.stringify({ status: "SUCCEEDED", output: "{}" }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  try {
    const { port } = server.address() as { port: number };
    const out = await run<{ status: string }>(
      { endpoint: `http://127.0.0.1:${port}`, region: "us-east-1", accessKeyId: "a", secretAccessKey: "b" },
      "sfn",
      "TestState",
      { definition: '{"Type":"Pass","End":true}', input: "{}" },
    );
    assert.equal(out.status, "SUCCEEDED");
    assert.deepEqual(hosts, [`127.0.0.1:${port}`]);
  } finally {
    server.close();
  }
});
