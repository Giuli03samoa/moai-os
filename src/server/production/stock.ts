import { db } from "../db";
import { audit } from "../audit";
import { enqueue } from "../jobs/queue";
import { loadConnection } from "../connectors/registry";
import { ShopifyClient } from "../connectors/shopify/client";
import { ADJUST_RECEIVED, VARIANT_INVENTORY, type AdjustReceivedResponse, type VariantInventoryResponse } from "../connectors/shopify/queries";

/** Whether the Shopify app may change stock quantities (Giulio grants write_inventory in the app settings). */
export function canWriteInventory(conn: { status: string; grantedScopes: string[] } | null | undefined) {
  return !!conn && conn.status === "CONNECTED" && conn.grantedScopes.includes("write_inventory");
}

export type ReceiptLineInput = { variantId: string; quantity: number };

/** Records goods received from a production order. Nothing reaches Shopify here. */
export async function createReceipt(args: { organizationId: string; productionOrderId: string; userId: string; receivedAt: Date; notes?: string | null; lines: ReceiptLineInput[] }) {
  const po = await db.productionOrder.findFirst({
    where: { id: args.productionOrderId, organizationId: args.organizationId },
    include: { garmentSpec: { select: { productId: true } } },
  });
  if (!po) throw new Error("Ordine di produzione non trovato");
  const productId = po.garmentSpec?.productId;
  if (!productId) throw new Error("Collega prima l'ordine a un capo venduto su Shopify");
  const lines = args.lines.filter((l) => Number.isInteger(l.quantity) && l.quantity > 0);
  if (!lines.length) throw new Error("Inserisci almeno una quantità");
  if (lines.some((l) => l.quantity > 10_000)) throw new Error("Quantità non plausibile");
  const variants = await db.productVariant.findMany({ where: { organizationId: args.organizationId, productId, deletedAt: null, id: { in: lines.map((l) => l.variantId) } }, select: { id: true } });
  if (variants.length !== new Set(lines.map((l) => l.variantId)).size) throw new Error("Una delle varianti non appartiene a questo prodotto");

  const receipt = await db.$transaction(async (tx) => {
    const r = await tx.stockReceipt.create({
      data: { organizationId: args.organizationId, productionOrderId: po.id, receivedAt: args.receivedAt, notes: args.notes ?? null, createdById: args.userId, lines: { create: lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity })) } },
    });
    if (!["RECEIVED", "CANCELLED"].includes(po.status)) await tx.productionOrder.update({ where: { id: po.id }, data: { status: "RECEIVED", receivedAt: args.receivedAt } });
    return r;
  });
  await audit({ organizationId: args.organizationId, userId: args.userId, action: "inventory.receipt_created", entityType: "StockReceipt", entityId: receipt.id, metadata: { productionOrder: po.reference, pieces: lines.reduce((a, l) => a + l.quantity, 0) } });
  return receipt;
}

/** Removes a receipt that was never sent (a typing mistake). */
export async function deleteReceipt(organizationId: string, receiptId: string, userId: string) {
  const r = await db.stockReceipt.findFirst({ where: { id: receiptId, organizationId }, include: { lines: true } });
  if (!r) throw new Error("Carico non trovato");
  if (r.lines.some((l) => l.sentAt)) throw new Error("Questo carico è già (in parte) su Shopify: non si può più eliminare");
  await db.stockReceipt.delete({ where: { id: r.id } });
  await audit({ organizationId, userId, action: "inventory.receipt_deleted", entityType: "StockReceipt", entityId: r.id });
}

/** Applies one line on the store. `key` is the idempotency key, `reference` the receipt URI. */
export type StockAdjuster = (args: { variantExternalId: string; delta: number; key: string; reference: string }) => Promise<{ quantityAfter: number | null }>;

export function shopifyAdjuster(client: ShopifyClient): StockAdjuster {
  return async ({ variantExternalId, delta, key, reference }) => {
    const inv = await client.query<VariantInventoryResponse>(VARIANT_INVENTORY, { id: variantExternalId });
    const item = inv.productVariant?.inventoryItem;
    if (!item) throw new Error("Variante non trovata su Shopify");
    if (!item.tracked) throw new Error("Su Shopify questa variante non ha l'inventario tracciato");
    const locations = item.inventoryLevels.nodes.map((n) => n.location).filter((l) => l.isActive);
    if (locations.length !== 1) throw new Error(locations.length ? `La variante è in ${locations.length} magazzini Shopify: scegli tu dove caricarla dall'admin` : "La variante non è assegnata a nessun magazzino Shopify");
    const res = await client.query<AdjustReceivedResponse>(ADJUST_RECEIVED, {
      key,
      input: { name: "available", reason: "received", referenceDocumentUri: reference, changes: [{ inventoryItemId: item.id, locationId: locations[0]!.id, delta, changeFromQuantity: null }] },
    });
    const errors = res.inventoryAdjustQuantities.userErrors;
    if (errors.length) throw new Error(errors.map((e) => e.message).join("; "));
    const change = res.inventoryAdjustQuantities.inventoryAdjustmentGroup?.changes.find((c) => c.name === "available");
    return { quantityAfter: change?.quantityAfterChange ?? null };
  };
}

/**
 * Sends a receipt to Shopify, line by line. A line already applied is skipped; an interrupted send
 * can be repeated safely (same idempotency key per line). Started only by a person with a button.
 */
export async function sendReceipt(organizationId: string, receiptId: string, userId: string, adjust?: StockAdjuster) {
  const r = await db.stockReceipt.findFirst({ where: { id: receiptId, organizationId }, include: { lines: { include: { variant: true } }, productionOrder: { select: { reference: true } } } });
  if (!r) throw new Error("Carico non trovato");
  if (r.status === "SENT") return { sent: 0, alreadySent: true };
  let adjuster = adjust;
  if (!adjuster) {
    const loaded = await loadConnection(organizationId, "shopify");
    if (!loaded || !canWriteInventory(loaded.connection)) throw new Error("MOAI OS non ha ancora il permesso di cambiare le quantità su Shopify (write_inventory)");
    adjuster = shopifyAdjuster(new ShopifyClient(loaded));
  }
  let sent = 0;
  try {
    for (const line of r.lines) {
      if (line.sentAt) continue;
      if (line.variant.source !== "SHOPIFY") throw new Error(`La variante ${line.variant.title} non viene da Shopify`);
      await adjuster({ variantExternalId: line.variant.externalId, delta: line.quantity, key: `moai-receipt-line-${line.id}`, reference: `gid://moai-os/StockReceipt/${r.id}` });
      await db.stockReceiptLine.update({ where: { id: line.id }, data: { sentAt: new Date() } });
      sent++;
    }
  } catch (e) {
    const message = (e as Error).message.slice(0, 500);
    await db.stockReceipt.update({ where: { id: r.id }, data: { status: "FAILED", lastError: message } });
    await audit({ organizationId, userId, action: "inventory.receipt_send_failed", entityType: "StockReceipt", entityId: r.id, metadata: { sent, error: message } });
    throw new Error(`${sent ? `${sent} righe inviate, poi: ` : ""}${message}`);
  }
  await db.stockReceipt.update({ where: { id: r.id }, data: { status: "SENT", sentAt: new Date(), sentById: userId, lastError: null } });
  await audit({ organizationId, userId, action: "inventory.receipt_sent", entityType: "StockReceipt", entityId: r.id, metadata: { productionOrder: r.productionOrder.reference, lines: sent, pieces: r.lines.reduce((a, l) => a + l.quantity, 0) } });
  // Refresh the local copy of the store quantities.
  const conn = await db.integrationConnection.findFirst({ where: { organizationId, key: "shopify" }, select: { id: true } });
  if (conn) await enqueue({ organizationId, connectionId: conn.id, type: "shopify.products.sync", payload: {}, dedupeKey: `shopify.products.sync:${conn.id}`, triggeredBy: `user:${userId}` });
  return { sent, alreadySent: false };
}
