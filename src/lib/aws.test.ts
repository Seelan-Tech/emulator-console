import assert from "node:assert/strict";

import { test } from "vitest";

import { operations, redirectRegion, run, serviceNames } from "./aws";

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

// A stand-in for the emulator's S3 front door that, like AWS (and the emulator from 1.0.1421), refuses a call that
// reaches a bucket through the wrong region and says which region to use.
async function s3Server(answer: (region: string) => { status: number; body: string }) {
  const { createServer } = await import("node:http");
  const regions: string[] = [];
  const server = createServer((req, res) => {
    const region = /Credential=[^/]+\/\d+\/([^/]+)\//.exec(String(req.headers.authorization))?.[1] ?? "";
    regions.push(region);
    const { status, body } = answer(region);
    res.statusCode = status;
    res.setHeader("content-type", "application/xml");
    res.end(body);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address() as { port: number };
  const conn = { endpoint: `http://127.0.0.1:${port}`, region: "us-east-1", accessKeyId: "a", secretAccessKey: "b" };
  return { conn, regions, close: () => server.close() };
}
const redirect = (message: string) =>
  `<?xml version="1.0" encoding="UTF-8"?><Error><Code>PermanentRedirect</Code><Message>${message}</Message></Error>`;
const WEST = "The bucket is in this region: us-west-2. Please use this region to retry the request";

test("an S3 call for a bucket of another region is repeated once in that region", async () => {
  const s = await s3Server((region) =>
    region === "us-west-2"
      ? {
          status: 200,
          body: '<LocationConstraint xmlns="http://s3.amazonaws.com/doc/2006-03-01/">us-west-2</LocationConstraint>',
        }
      : { status: 301, body: redirect(WEST) },
  );
  try {
    const out = await run<{ LocationConstraint?: string }>(s.conn, "s3", "GetBucketLocation", { Bucket: "b" });
    assert.equal(out.LocationConstraint, "us-west-2");
    assert.deepEqual(s.regions, ["us-east-1", "us-west-2"]);
  } finally {
    s.close();
  }
});

test("a redirect that names no region, or one that repeats, is not chased", async () => {
  const unnamed = await s3Server(() => ({ status: 301, body: redirect("Use the regional endpoint") }));
  try {
    await assert.rejects(run(unnamed.conn, "s3", "GetBucketLocation", { Bucket: "b" }), { name: "PermanentRedirect" });
    assert.deepEqual(unnamed.regions, ["us-east-1"]);
  } finally {
    unnamed.close();
  }
  const looping = await s3Server(() => ({ status: 301, body: redirect(WEST) }));
  try {
    await assert.rejects(run(looping.conn, "s3", "GetBucketLocation", { Bucket: "b" }), { name: "PermanentRedirect" });
    assert.deepEqual(looping.regions, ["us-east-1", "us-west-2"]);
  } finally {
    looping.close();
  }
});

test("redirectRegion reads the region from the message, and only from a PermanentRedirect", () => {
  assert.equal(redirectRegion(Object.assign(new Error(WEST), { name: "PermanentRedirect" })), "us-west-2");
  assert.equal(redirectRegion(Object.assign(new Error(WEST), { name: "Other" })), undefined);
  assert.equal(redirectRegion("nope"), undefined);
});
