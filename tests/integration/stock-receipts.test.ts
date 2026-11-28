import { describe, expect, it } from "vitest";
import { db } from "@/server/db";
import { createReceipt, deleteReceipt, sendReceipt, type StockAdjuster } from "@/server/production/stock";
import { makeOrg, makeUser } from "./helpers";

async function setup() {
  const org = await makeOrg();
  const user = await makeUser(org.id);
  const product = await db.product.create({ data: { organizationId: org.id, source: "SHOPIFY", externalId: `gid://shopify/Product/${org.id}`, title: "Motion LS" } });
  const variant = (title: string, n: number) =>
    db.productVariant.create({ data: { organizationId: org.id, productId: product.id, source: "SHOPIFY", externalId: `gid://shopify/ProductVariant/${org.id}-${n}`, title, price: 59, currency: "EUR", inventoryQuantity: 0, inventoryTracked: true } });
  const [bm, bl, gm] = [await variant("Black / M", 1), await variant("Black / L", 2), await variant("Graphite / M", 3)];
  const other = await db.product.create({ data: { organizationId: org.id, source: "SHOPIFY", externalId: `gid://shopify/Product/${org.id}-x`, title: "Altro", variants: { create: { organizationId: org.id, source: "SHOPIFY", externalId: `gid://shopify/ProductVariant/${org.id}-x`, title: "M", price: 39, currency: "EUR" } } }, include: { variants: true } });
  const garment = await db.garmentSpec.create({ data: { organizationId: org.id, name: "Motion LS", productId: product.id } });
  const po = await db.productionOrder.create({ data: { organizationId: org.id, reference: "PO-T-1", description: "Maglie", status: "ORDERED", quantity: 12, garmentSpecId: garment.id } });
  return { org, user, po, bm, bl, gm, foreign: other.variants[0]! };
}

describe("stock receipts from production orders", () => {
  it("records a receipt, marks the order received and validates the lines", async () => {
    const { org, user, po, bm, bl, foreign } = await setup();
    const base = { organizationId: org.id, productionOrderId: po.id, userId: user.id, receivedAt: new Date("2026-11-27T12:00:00Z") };
    await expect(createReceipt({ ...base, lines: [{ variantId: bm.id, quantity: 0 }] })).rejects.toThrow(/almeno una/);
    await expect(createReceipt({ ...base, lines: [{ variantId: foreign.id, quantity: 2 }] })).rejects.toThrow(/non appartiene/);
    const r = await createReceipt({ ...base, lines: [{ variantId: bm.id, quantity: 5 }, { variantId: bl.id, quantity: 7 }, { variantId: foreign.id, quantity: 0 }] });
    const saved = await db.stockReceipt.findUniqueOrThrow({ where: { id: r.id }, include: { lines: true } });
    expect(saved.status).toBe("DRAFT");
    expect(saved.lines.map((l) => l.quantity).sort()).toEqual([5, 7]);
    const order = await db.productionOrder.findUniqueOrThrow({ where: { id: po.id } });
    expect(order.status).toBe("RECEIVED");
    expect(order.receivedAt?.toISOString()).toBe("2026-11-27T12:00:00.000Z");
  });

  it("sends each line once, resumes after a failure and never re-adds a sent line", async () => {
    const { org, user, po, bm, bl, gm } = await setup();
    const r = await createReceipt({ organizationId: org.id, productionOrderId: po.id, userId: user.id, receivedAt: new Date(), lines: [{ variantId: bm.id, quantity: 5 }, { variantId: bl.id, quantity: 4 }, { variantId: gm.id, quantity: 3 }] });

    // Without the Shopify permission nothing is sent.
    await expect(sendReceipt(org.id, r.id, user.id)).rejects.toThrow(/write_inventory/);

    const calls: Array<{ variantExternalId: string; delta: number; key: string; reference: string }> = [];
    let failOn: string | null = bl.externalId;
    const fake: StockAdjuster = async (a) => {
      if (a.variantExternalId === failOn) throw new Error("Shopify irraggiungibile");
      calls.push(a);
      return { quantityAfter: a.delta };
    };
    await expect(sendReceipt(org.id, r.id, user.id, fake)).rejects.toThrow(/1 righe inviate.*irraggiungibile/);
    let saved = await db.stockReceipt.findUniqueOrThrow({ where: { id: r.id }, include: { lines: true } });
    expect(saved.status).toBe("FAILED");
    expect(saved.lines.filter((l) => l.sentAt)).toHaveLength(1);
    await expect(deleteReceipt(org.id, r.id, user.id)).rejects.toThrow(/già/);

    failOn = null;
    await sendReceipt(org.id, r.id, user.id, fake);
    saved = await db.stockReceipt.findUniqueOrThrow({ where: { id: r.id }, include: { lines: true } });
    expect(saved.status).toBe("SENT");
    expect(saved.lines.every((l) => l.sentAt)).toBe(true);
    expect(calls.map((c) => c.delta).sort()).toEqual([3, 4, 5]); // the first line was not sent twice
    expect(new Set(calls.map((c) => c.key)).size).toBe(3);
    expect(calls.every((c) => c.key.startsWith("moai-receipt-line-") && c.reference === `gid://moai-os/StockReceipt/${r.id}`)).toBe(true);

    expect((await sendReceipt(org.id, r.id, user.id, fake)).alreadySent).toBe(true);
    expect(calls).toHaveLength(3);
    expect(await db.auditLog.count({ where: { organizationId: org.id, action: "inventory.receipt_sent" } })).toBe(1);
  });

  it("lets a never-sent receipt be deleted", async () => {
    const { org, user, po, bm } = await setup();
    const r = await createReceipt({ organizationId: org.id, productionOrderId: po.id, userId: user.id, receivedAt: new Date(), lines: [{ variantId: bm.id, quantity: 1 }] });
    await deleteReceipt(org.id, r.id, user.id);
    expect(await db.stockReceipt.count({ where: { id: r.id } })).toBe(0);
  });
});
