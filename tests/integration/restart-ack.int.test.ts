import { describe, expect, test, vi } from "vitest";

import { one, query } from "@/lib/db";
import { runFixtureOnTarget } from "@/lib/fixture-runs";
import type { FixtureRow } from "@/lib/repo";
import type { TargetRow } from "@/lib/targets";

import { seedFixture, seedTarget } from "../support/seed";

const outcome = vi.hoisted(() => ({ ok: true }));
vi.mock("@/lib/execute", () => ({
  execute: async () =>
    outcome.ok ? { ok: true, ms: 1, output: {} } : { ok: false, ms: 1, error: { message: "refused" } },
}));

const STEPS = JSON.stringify([
  { service: "s3", operation: "CreateBucket", input: { Bucket: "a" } },
  { service: "s3", operation: "CreateBucket", input: { Bucket: "b" } },
]);

// A target that restarted an hour ago, with a two-step baseline and one other fixture.
async function restarted(restartedAt = "2020-01-01T00:00:00.000Z") {
  const targetId = await seedTarget();
  const baseline = await seedFixture("baseline");
  const other = await seedFixture("other");
  await query("update fixtures set steps = $1", [STEPS]);
  await query("update targets set baseline_fixture_id = $2, restarted_at = $3 where id = $1", [
    targetId,
    baseline,
    restartedAt,
  ]);
  return { targetId, baseline, other };
}

async function acknowledged(targetId: string, fixtureId: string, o: { trigger?: "restart"; fromStep?: number } = {}) {
  const target = (await one<TargetRow>("select * from targets where id = $1", [targetId]))!;
  const fixture = (await one<FixtureRow>("select * from fixtures where id = $1", [fixtureId]))!;
  await runFixtureOnTarget({ fixture, target, trigger: o.trigger ?? "manual", fromStep: o.fromStep });
  const row = await one<TargetRow>("select * from targets where id = $1", [targetId]);
  return row!.restart_acknowledged_at !== null;
}

describe("a baseline run and the restart banner", () => {
  test("a full, successful run of the baseline by hand acknowledges the restart", async () => {
    outcome.ok = true;
    const { targetId, baseline } = await restarted();
    expect(await acknowledged(targetId, baseline)).toBe(true);
  });

  test("another fixture, a failed run, a resumed run and the automatic replay do not", async () => {
    const { targetId, baseline, other } = await restarted();
    outcome.ok = true;
    expect(await acknowledged(targetId, other)).toBe(false);
    expect(await acknowledged(targetId, baseline, { fromStep: 1 })).toBe(false);
    expect(await acknowledged(targetId, baseline, { trigger: "restart" })).toBe(false);
    outcome.ok = false;
    expect(await acknowledged(targetId, baseline)).toBe(false);
  });

  test("a restart noticed after the run began is not acknowledged by it", async () => {
    outcome.ok = true;
    const { targetId, baseline } = await restarted("2999-01-01T00:00:00.000Z");
    expect(await acknowledged(targetId, baseline)).toBe(false);
  });
});
