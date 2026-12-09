import { Prisma } from "@prisma/client";
import { TZDate } from "@date-fns/tz";
import { db } from "../db";
import { saleDescription } from "../receipts/receipts";
import type { Range } from "./dashboard";

/**
 * Sales at a glance, for the phone: online orders (Shopify) plus face-to-face sales (SumUp).
 * Same definitions as the dashboard: orders are counted net of refunds, cancelled and test orders
 * are left out; SumUp counts successful sales minus refunds and chargebacks.
 */

export type SaleRow = {
  id: string;
  channel: "online" | "inPerson";
  title: string;
  detail: string | null;
  amount: string; // positive; refunds are flagged by `refund`
  refund: boolean;
  at: Date;
  href: string;
  status: "ok" | "toShip" | "refunded" | "receiptMissing";
};

export type SalesOverview = {
  total: string;
  online: { amount: string; count: number };
  inPerson: { amount: string; count: number };
  average: string | null; // per sale, refunds excluded from the count
  days: Array<{ date: string; amount: string }>; // one entry per day of the range (org timezone), oldest first
  recent: SaleRow[];
};

const D = (v: Prisma.Decimal | number | string | null | undefined) => new Prisma.Decimal(v ?? 0);
const UNFULFILLED = ["UNFULFILLED", "PARTIALLY_FULFILLED", "IN_PROGRESS", "OPEN", "SCHEDULED", "ON_HOLD", "PENDING_FULFILLMENT"];
const DAY_MS = 86_400_000;

function dayKey(d: Date, tz: string) {
  const z = new TZDate(d, tz);
  return `${z.getFullYear()}-${String(z.getMonth() + 1).padStart(2, "0")}-${String(z.getDate()).padStart(2, "0")}`;
}

export async function getSalesOverview(orgId: string, range: Range, tz: string, recentLimit = 40): Promise<SalesOverview> {
  const inRange = { gte: range.from, lte: range.to };
  const [orders, pos] = await Promise.all([
    db.order.findMany({
      where: { organizationId: orgId, deletedAt: null, test: false, cancelledAt: null, processedAt: inRange },
      orderBy: { processedAt: "desc" },
      select: { id: true, name: true, totalPrice: true, totalRefunded: true, financialStatus: true, fulfillmentStatus: true, processedAt: true, customer: { select: { displayName: true } }, items: { select: { title: true, quantity: true }, take: 3 } },
    }),
    db.paymentTransaction.findMany({
      where: { organizationId: orgId, deletedAt: null, ledger: "PROCESSOR", inPerson: true, status: "SUCCESS", kind: { in: ["SALE", "CAPTURE", "REFUND", "CHARGEBACK"] }, processedAt: inRange },
      orderBy: { processedAt: "desc" },
      select: { id: true, kind: true, amount: true, processedAt: true, fiscalDocAt: true, orderRef: true, raw: true },
    }),
  ]);

  let online = D(0);
  let inPerson = D(0);
  let inPersonCount = 0;
  const byDay = new Map<string, Prisma.Decimal>();
  const addDay = (d: Date, v: Prisma.Decimal) => {
    const k = dayKey(d, tz);
    byDay.set(k, (byDay.get(k) ?? D(0)).plus(v));
  };

  const rows: SaleRow[] = [];
  for (const o of orders) {
    const net = D(o.totalPrice).minus(D(o.totalRefunded));
    online = online.plus(net);
    addDay(o.processedAt, net);
    const items = o.items.map((i) => (i.quantity > 1 ? `${i.quantity} × ${i.title}` : i.title)).join(", ");
    rows.push({
      id: o.id,
      channel: "online",
      title: `Ordine ${o.name}`,
      detail: [o.customer?.displayName, items].filter(Boolean).join(" · ") || null,
      amount: D(o.totalPrice).toFixed(2),
      refund: false,
      at: o.processedAt,
      href: `/orders/${o.id}`,
      status: D(o.totalRefunded).gt(0) ? "refunded" : UNFULFILLED.includes(o.fulfillmentStatus) ? "toShip" : "ok",
    });
  }
  for (const t of pos) {
    const refund = t.kind === "REFUND" || t.kind === "CHARGEBACK";
    const amount = D(t.amount);
    inPerson = refund ? inPerson.minus(amount) : inPerson.plus(amount);
    if (!refund) inPersonCount++;
    addDay(t.processedAt, refund ? amount.negated() : amount);
    rows.push({
      id: t.id,
      channel: "inPerson",
      title: refund ? "Rimborso SumUp" : "Vendita SumUp",
      detail: saleDescription(t.raw),
      amount: amount.toFixed(2),
      refund,
      at: t.processedAt,
      href: refund ? "/payments?provider=sumup" : "/receipts",
      status: refund || t.fiscalDocAt ? "ok" : "receiptMissing", // a refund row already reads "Rimborso SumUp"
    });
  }
  rows.sort((a, b) => b.at.getTime() - a.at.getTime());

  // One bar per day (at most 31, so a year view stays readable: then the series is skipped).
  const days: SalesOverview["days"] = [];
  const span = Math.round((range.to.getTime() - range.from.getTime()) / DAY_MS);
  if (span <= 31) {
    for (let t = range.from.getTime(); t <= range.to.getTime(); t += DAY_MS) {
      const k = dayKey(new Date(t), tz);
      if (days[days.length - 1]?.date !== k) days.push({ date: k, amount: (byDay.get(k) ?? D(0)).toFixed(2) });
    }
  }

  const count = orders.length + inPersonCount;
  const total = online.plus(inPerson);
  return {
    total: total.toFixed(2),
    online: { amount: online.toFixed(2), count: orders.length },
    inPerson: { amount: inPerson.toFixed(2), count: inPersonCount },
    average: count ? total.div(count).toFixed(2) : null,
    days,
    recent: rows.slice(0, recentLimit),
  };
}
