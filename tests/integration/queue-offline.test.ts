import { afterEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { claimNext, closeSupersededJobs, enqueue } from "@/server/jobs/queue";
import { runJob } from "@/server/jobs/worker";
import { handlers } from "@/server/jobs/handlers";
import { connectivity, OFFLINE_ERROR } from "@/server/jobs/offline";
import { makeOrg as makeTestOrg } from "./helpers";

const realProbe = connectivity.online;
const orgs: string[] = [];
const makeOrg = async () => {
  const org = await makeTestOrg();
  orgs.push(org.id);
  return org;
};
afterEach(async () => {
  connectivity.online = realProbe;
  delete handlers["test.network"];
  // Leave nothing claimable behind for the other queue tests.
  await db.syncJob.updateMany({ where: { organizationId: { in: orgs }, status: { in: ["QUEUED", "FAILED"] } }, data: { status: "CANCELLED" } });
});

async function runOne(id: string) {
  await db.syncJob.updateMany({ where: { id }, data: { runAt: new Date(0) } });
  const job = await claimNext("w-test");
  expect(job?.id).toBe(id);
  await runJob(job!);
  return db.syncJob.findUniqueOrThrow({ where: { id } });
}

describe("sync queue with the Mac offline", () => {
  it("does not spend attempts on network errors while there is no connection", async () => {
    const org = await makeOrg();
    handlers["test.network"] = async () => {
      throw new TypeError("fetch failed");
    };
    const { job } = await enqueue({ organizationId: org.id, type: "test.network", dedupeKey: `test.network:${org.id}`, triggeredBy: "test", maxAttempts: 2 });

    connectivity.online = async () => false;
    for (let i = 0; i < 4; i++) {
      const j = await runOne(job.id);
      expect(j.status).toBe("FAILED");
      expect(j.attempts).toBe(0);
      expect(j.lastError).toBe(OFFLINE_ERROR);
      expect(j.runAt.getTime()).toBeGreaterThan(Date.now() + 60_000);
    }

    // With a working connection the same error is a real failure and counts.
    connectivity.online = async () => true;
    expect((await runOne(job.id)).attempts).toBe(1);
    const dead = await runOne(job.id);
    expect(dead.status).toBe("DEAD");
    expect(dead.lastError).toBe("fetch failed");
  });

  it("does not stack scheduled runs behind one waiting to retry", async () => {
    const org = await makeOrg();
    const key = `test.sched:${org.id}`;
    const { job } = await enqueue({ organizationId: org.id, type: "test.sched", dedupeKey: key, triggeredBy: "schedule" });
    await db.syncJob.update({ where: { id: job.id }, data: { status: "FAILED" } });
    expect((await enqueue({ organizationId: org.id, type: "test.sched", dedupeKey: key, triggeredBy: "schedule", skipIfFailed: true })).deduplicated).toBe(true);
    expect((await enqueue({ organizationId: org.id, type: "test.sched", dedupeKey: key, triggeredBy: "user:x" })).deduplicated).toBe(false);
  });

  it("closes failures already covered by a later successful sync", async () => {
    const org = await makeOrg();
    const key = `test.sync:${org.id}`;
    const base = { organizationId: org.id, type: "test.sync", triggeredBy: "test" };
    const t = (m: number) => new Date(Date.now() - m * 60_000);
    const dead = await db.syncJob.create({ data: { ...base, dedupeKey: key, status: "DEAD", createdAt: t(30), lastError: "fetch failed" } });
    const page = await db.syncJob.create({ data: { ...base, dedupeKey: key, status: "FAILED", createdAt: t(25), payload: { after: "cursor" } } });
    const plain = await db.syncJob.create({ data: { ...base, dedupeKey: key, status: "FAILED", createdAt: t(20) } });
    await db.syncJob.create({ data: { ...base, dedupeKey: key, status: "SUCCEEDED", createdAt: t(10) } });
    const later = await db.syncJob.create({ data: { ...base, dedupeKey: key, status: "DEAD", createdAt: t(5) } });
    const other = await db.syncJob.create({ data: { ...base, dedupeKey: `${key}:other`, status: "DEAD", createdAt: t(30) } });

    expect(await closeSupersededJobs()).toBeGreaterThanOrEqual(2);
    const status = async (id: string) => (await db.syncJob.findUniqueOrThrow({ where: { id } })).status;
    expect(await status(dead.id)).toBe("CANCELLED");
    expect(await status(plain.id)).toBe("CANCELLED");
    expect(await status(page.id)).toBe("FAILED"); // a page of an interrupted sync keeps retrying
    expect(await status(later.id)).toBe("DEAD"); // failed after the last success: still needs attention
    expect(await status(other.id)).toBe("DEAD");
    const closed = await db.syncJob.findUniqueOrThrow({ where: { id: dead.id } });
    expect(closed.lastError).toBe("fetch failed");
    expect(closed.log.at(-1)).toMatch(/successiva dello stesso tipo è riuscita/);
  });
});
