import { describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { getSalesOverview } from "@/server/metrics/sales";
import { makeOrg } from "./helpers";

describe("sales overview (phone Vendite tab)", () => {
  it("adds online orders and SumUp sales, nets refunds, skips test and cancelled orders", async () => {
    const org = await makeOrg();
    const d1 = new Date("2026-11-13T10:00:00Z");
    const d2 = new Date("2026-11-14T18:00:00Z");
    const order = (externalId: string, total: string, extra: Record<string, unknown> = {}) =>
      db.order.create({ data: { organizationId: org.id, source: "SHOPIFY", externalId, name: `#${externalId}`, currency: "EUR", subtotalPrice: total, totalPrice: total, financialStatus: "PAID", fulfillmentStatus: "UNFULFILLED", processedAt: d1, sourceUpdatedAt: d1, ...extra } });
    await order("1001", "80", { totalRefunded: "20" });
    await order("1002", "50", { fulfillmentStatus: "FULFILLED", processedAt: d2 });
    await order("1003", "999", { test: true });
    await order("1004", "999", { cancelledAt: d1 });
    const pos = { organizationId: org.id, source: "PAYMENT_API" as const, ledger: "PROCESSOR" as const, provider: "sumup", currency: "EUR", processedAt: d2, status: "SUCCESS" as const, inPerson: true };
    await db.paymentTransaction.create({ data: { ...pos, externalId: "s-1", kind: "SALE", amount: "70", fiscalDocAt: d2, fiscalDocKind: "RECEIPT" } });
    await db.paymentTransaction.create({ data: { ...pos, externalId: "s-2", kind: "SALE", amount: "130" } });
    await db.paymentTransaction.create({ data: { ...pos, externalId: "r-1", kind: "REFUND", amount: "30" } });
    await db.paymentTransaction.create({ data: { ...pos, externalId: "f-1", kind: "SALE", amount: "500", status: "FAILURE" } });

    const s = await getSalesOverview(org.id, { from: new Date("2026-11-13T00:00:00+01:00"), to: new Date("2026-11-14T23:59:59+01:00") }, "Europe/Rome");
    expect(s.online).toEqual({ amount: "110.00", count: 2 }); // (80 − 20) + 50
    expect(s.inPerson).toEqual({ amount: "170.00", count: 2 }); // 70 + 130 − 30
    expect(s.total).toBe("280.00");
    expect(s.average).toBe("70.00"); // 280 / 4 sales
    expect(s.days).toEqual([{ date: "2026-11-13", amount: "60.00" }, { date: "2026-11-14", amount: "220.00" }]);

    const times = s.recent.map((r) => r.at.getTime());
    expect(times).toEqual([...times].sort((a, b) => b - a)); // newest first
    expect(s.recent.at(-1)?.title).toBe("Ordine #1001");
    const byTitle = Object.fromEntries(s.recent.filter((r) => r.channel === "online").map((r) => [r.title, r.status]));
    expect(byTitle).toEqual({ "Ordine #1001": "refunded", "Ordine #1002": "ok" });
    const posRows = s.recent.filter((r) => r.channel === "inPerson");
    expect(posRows.filter((r) => r.status === "receiptMissing").map((r) => r.amount)).toEqual(["130.00"]);
    expect(posRows.find((r) => r.refund)?.amount).toBe("30.00");
    expect(s.recent).toHaveLength(5);
  });
});
