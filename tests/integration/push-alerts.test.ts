import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { runMonitor } from "@/server/agent/monitor";
import { __setPushSender, pushAlerts } from "@/server/notify/push";
import { makeOrg, makeUser } from "./helpers";

type Sent = { endpoint: string; payload: { title: string; body: string; url: string; tag: string } };

function capture(fail: Record<string, number> = {}) {
  const sent: Sent[] = [];
  __setPushSender(async (sub, payload) => {
    if (fail[sub.endpoint]) throw Object.assign(new Error("push service error"), { statusCode: fail[sub.endpoint] });
    sent.push({ endpoint: sub.endpoint, payload: JSON.parse(payload) });
  });
  return sent;
}

async function subscribe(orgId: string, userId: string, endpoint: string, minSeverity: "WARNING" | "CRITICAL" = "WARNING") {
  return db.pushSubscription.create({ data: { organizationId: orgId, userId, name: "iPhone", endpoint, p256dh: "BPub".padEnd(87, "A"), auth: "authsecret-123", minSeverity } });
}

describe("push notifications for alerts", () => {
  process.env.VAPID_PUBLIC_KEY ||= "BEl62iUYgUivxIkv69yViEuiBIa-Ib9-SkvMeAtA3LFgDzkrxZJjSgSnfckjBJuBkr3qBUYIHBQFLXYp5Nksh8U";
  process.env.VAPID_PRIVATE_KEY ||= "UUxI4O8-FbRouAevSmBQ6o18hgE4nSG3qwvJTfKc-ls";
  process.env.VAPID_SUBJECT ||= "https://moai.test";
  afterEach(() => __setPushSender(null));

  it("honours each device's level and drops devices the push service says are gone", async () => {
    const run = randomUUID().slice(0, 8);
    const org = await makeOrg();
    const user = await makeUser(org.id);
    await subscribe(org.id, user.id, `https://web.push.apple.com/all-${run}`);
    await subscribe(org.id, user.id, `https://web.push.apple.com/critical-only-${run}`, "CRITICAL");
    const gone = await subscribe(org.id, user.id, `https://web.push.apple.com/gone-${run}`);
    const sent = capture({ [`https://web.push.apple.com/gone-${run}`]: 410 });

    const n = await pushAlerts(org.id, [
      { dedupeKey: "invoices.overdue", severity: "CRITICAL", title: "3 fatture scadute", body: "…", href: "/invoices" },
      { dedupeKey: "shipments.problems", severity: "WARNING", title: "2 spedizioni ferme", body: "…", href: "/shipping" },
    ]);
    expect(n).toBe(3);
    expect(sent.filter((s) => s.endpoint.endsWith(`/all-${run}`)).map((s) => s.payload.body)).toEqual(["3 fatture scadute", "2 spedizioni ferme"]);
    expect(sent.filter((s) => s.endpoint.endsWith(`/critical-only-${run}`)).map((s) => s.payload.url)).toEqual(["/invoices"]);
    expect(await db.pushSubscription.findUnique({ where: { id: gone.id } })).toBeNull();
    expect((await db.pushSubscription.findFirstOrThrow({ where: { endpoint: `https://web.push.apple.com/all-${run}` } })).lastSuccessAt).not.toBeNull();
  });

  it("the monitor pushes a new alert once, not again on the next run", async () => {
    const run = randomUUID().slice(0, 8);
    const org = await makeOrg();
    const user = await makeUser(org.id);
    await subscribe(org.id, user.id, `https://web.push.apple.com/monitor-${run}`);
    await db.integrationConnection.create({ data: { organizationId: org.id, provider: "PACKLINK", key: "packlink", displayName: "Packlink", status: "ERROR", lastError: "401 Unauthorized" } });
    const sent = capture();

    await runMonitor(org.id);
    const first = sent.filter((s) => s.payload.tag === "integration.error:packlink");
    expect(first).toHaveLength(1);
    expect(first[0]!.payload).toMatchObject({ title: "MOAI OS · Avviso critico", body: "Packlink: connessione in errore", url: "/integrations/packlink" });

    await runMonitor(org.id);
    expect(sent.filter((s) => s.payload.tag === "integration.error:packlink")).toHaveLength(1);
  });
});
