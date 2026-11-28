import Link from "next/link";
import { notFound } from "next/navigation";
import { requireAuth, hasRole } from "@/server/auth/session";
import { db } from "@/server/db";
import { canWriteInventory } from "@/server/production/stock";
import { createReceiptAction, deleteReceiptAction, sendReceiptAction } from "@/server/actions/stock";
import { fmtDate } from "@/lib/format";
import { PRODUCTION_STATUS_LABEL } from "@/lib/labels";
import { Badge, Card, CardContent, CardDescription, CardHeader, CardTitle, Field, Input, Notice, PageHeader, Textarea } from "@/components/ui/primitives";
import { Button } from "@/components/ui/button";

const SIZE_ORDER = ["XXS", "XS", "S", "M", "L", "XL", "XXL", "XXXL"];
const RECEIPT_STATUS: Record<string, { label: string; tone: "ok" | "warn" | "bad" | "muted" }> = {
  DRAFT: { label: "Da inviare a Shopify", tone: "warn" },
  SENT: { label: "Su Shopify", tone: "ok" },
  FAILED: { label: "Invio non riuscito", tone: "bad" },
};

/** "Black / XS" → { colour: "Black", size: "XS" }; a single option is treated as the size. */
function splitTitle(title: string) {
  const parts = title.split(" / ").map((p) => p.trim());
  return parts.length >= 2 ? { colour: parts.slice(0, -1).join(" / "), size: parts.at(-1)! } : { colour: "", size: parts[0] ?? title };
}
const sizeRank = (s: string) => {
  const i = SIZE_ORDER.indexOf(s.toUpperCase());
  return i === -1 ? 100 : i;
};

export default async function ProductionOrderPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ notice?: string; error?: string }> }) {
  const auth = await requireAuth();
  const { id } = await params;
  const sp = await searchParams;
  const po = await db.productionOrder.findFirst({
    where: { id, organizationId: auth.organizationId },
    include: {
      supplier: { select: { name: true } },
      garmentSpec: { select: { id: true, name: true, product: { select: { id: true, title: true, variants: { where: { deletedAt: null }, select: { id: true, title: true, sku: true, inventoryQuantity: true, inventoryTracked: true } } } } } },
      stockReceipts: { orderBy: { createdAt: "desc" }, include: { lines: { include: { variant: { select: { title: true } } } } } },
    },
  });
  if (!po) notFound();
  const shopify = await db.integrationConnection.findFirst({ where: { organizationId: auth.organizationId, key: "shopify" }, select: { status: true, grantedScopes: true } });
  const canWrite = canWriteInventory(shopify);
  const canEdit = hasRole(auth.role, "OPERATIONS");
  const product = po.garmentSpec?.product ?? null;
  const st = PRODUCTION_STATUS_LABEL[po.status]!;

  const variants = (product?.variants ?? []).map((v) => ({ ...v, ...splitTitle(v.title) }));
  const colours = [...new Set(variants.map((v) => v.colour))];
  const sizes = [...new Set(variants.map((v) => v.size))].sort((a, b) => sizeRank(a) - sizeRank(b));
  const cell = new Map(variants.map((v) => [`${v.colour}|${v.size}`, v]));
  const received = po.stockReceipts.reduce((a, r) => a + r.lines.reduce((b, l) => b + l.quantity, 0), 0);

  return (
    <div>
      <PageHeader
        eyebrow={<Link href="/production" className="hover:underline">Produzione · Ordini</Link>}
        title={`${po.reference} · carico in magazzino`}
        subtitle={[po.description, po.supplier?.name, po.quantity ? `${po.quantity} pezzi ordinati` : null].filter(Boolean).join(" · ")}
        actions={<Button asChild variant="ghost" size="sm"><Link href="/production">← Tutti gli ordini</Link></Button>}
      />
      {sp.notice ? <div className="mb-4"><Notice tone="ok">{sp.notice}</Notice></div> : null}
      {sp.error ? <div className="mb-4"><Notice tone="bad">{sp.error}</Notice></div> : null}
      <div className="mb-4 flex flex-wrap items-center gap-3 text-sm">
        <Badge tone={st.tone}>{st.label}</Badge>
        {po.receivedAt ? <span className="text-graphite">ricevuto il {fmtDate(po.receivedAt, auth.timezone)}</span> : null}
        <span className="text-graphite">Caricati finora: <span className="tabular font-medium text-blackout">{received}</span>{po.quantity ? ` su ${po.quantity}` : ""}</span>
      </div>

      {!product ? (
        <Notice tone="warn">
          Per caricare la merce l&apos;ordine deve essere collegato a un capo e il capo al suo prodotto Shopify.{" "}
          {po.garmentSpec ? <Link href={`/production/garments/${po.garmentSpec.id}`} className="underline">Apri la scheda di {po.garmentSpec.name}</Link> : "Collega l'ordine dalla scheda del capo."}
        </Notice>
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex flex-col gap-6">
            {po.stockReceipts.map((r) => {
              const rs = RECEIPT_STATUS[r.status] ?? RECEIPT_STATUS.DRAFT!;
              const pieces = r.lines.reduce((a, l) => a + l.quantity, 0);
              const anySent = r.lines.some((l) => l.sentAt);
              return (
                <Card key={r.id}>
                  <CardHeader>
                    <CardTitle className="flex flex-wrap items-center gap-2">Carico del {fmtDate(r.receivedAt, auth.timezone)} · {pieces} pezzi <Badge tone={rs.tone}>{rs.label}</Badge></CardTitle>
                    {r.notes ? <CardDescription>{r.notes}</CardDescription> : null}
                  </CardHeader>
                  <CardContent className="flex flex-col gap-3">
                    <div className="flex flex-wrap gap-2 text-xs">
                      {r.lines.map((l) => <span key={l.id} className={`rounded-full px-2 py-1 ${l.sentAt ? "bg-cloud text-graphite" : "bg-crocus/40 text-blackout"}`}>{l.variant.title}: <span className="tabular font-medium">{l.quantity}</span></span>)}
                    </div>
                    {r.lastError && r.status !== "SENT" ? <Notice tone="bad">{r.lastError}</Notice> : null}
                    {r.status === "SENT" ? <p className="text-xs text-graphite">Inviato a Shopify {r.sentAt ? fmtDate(r.sentAt, auth.timezone, true) : ""}.</p> : null}
                    {canEdit && r.status !== "SENT" ? (
                      <div className="flex flex-wrap gap-2">
                        <form action={sendReceiptAction}>
                          <input type="hidden" name="productionOrderId" value={po.id} /><input type="hidden" name="receiptId" value={r.id} />
                          <Button type="submit" size="sm" disabled={!canWrite}>{r.status === "FAILED" ? "Riprova l'invio a Shopify" : `Aggiungi ${pieces} pezzi su Shopify`}</Button>
                        </form>
                        {!anySent ? (
                          <form action={deleteReceiptAction}>
                            <input type="hidden" name="productionOrderId" value={po.id} /><input type="hidden" name="receiptId" value={r.id} />
                            <Button type="submit" size="sm" variant="outline">Elimina (errore di battitura)</Button>
                          </form>
                        ) : null}
                      </div>
                    ) : null}
                  </CardContent>
                </Card>
              );
            })}

            {canEdit ? (
              <Card>
                <CardHeader>
                  <CardTitle>Nuovo carico</CardTitle>
                  <CardDescription>Conta i pezzi arrivati e scrivili per colore e taglia. Il numero piccolo è la quantità oggi su Shopify. Su Shopify non cambia niente finché non premi il pulsante di invio.</CardDescription>
                </CardHeader>
                <CardContent>
                  <form action={createReceiptAction} className="flex flex-col gap-4">
                    <input type="hidden" name="productionOrderId" value={po.id} />
                    <div className="overflow-x-auto">
                      <table className="text-sm">
                        <thead><tr><th className="pr-3 text-left text-[11px] font-normal uppercase tracking-wide text-graphite">{colours.length > 1 || colours[0] ? "Colore" : ""}</th>{sizes.map((s) => <th key={s} className="px-1 text-center text-[11px] font-normal uppercase tracking-wide text-graphite">{s}</th>)}</tr></thead>
                        <tbody>
                          {colours.map((c) => (
                            <tr key={c}>
                              <td className="whitespace-nowrap py-1 pr-3 font-medium">{c || product.title}</td>
                              {sizes.map((s) => {
                                const v = cell.get(`${c}|${s}`);
                                return (
                                  <td key={s} className="px-1 py-1 text-center">
                                    {v ? <><Input name={`qty:${v.id}`} inputMode="numeric" pattern="[0-9]*" className="h-8 w-14 text-center tabular" aria-label={`${v.title}`} /><span className="mt-0.5 block text-[10px] text-graphite tabular">{v.inventoryTracked === false ? "non tracciato" : (v.inventoryQuantity ?? "—")}</span></> : <span className="text-graphite">—</span>}
                                  </td>
                                );
                              })}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="flex flex-wrap items-end gap-3">
                      <Field label="Data di arrivo"><Input type="date" name="receivedAt" defaultValue={new Date().toISOString().slice(0, 10)} className="w-40" /></Field>
                      <Field label="Note (facoltative)" className="min-w-60 flex-1"><Textarea name="notes" rows={1} placeholder="es. 2 pezzi difettosi resi a Studio 33" /></Field>
                    </div>
                    <div><Button type="submit">Registra il carico</Button></div>
                  </form>
                </CardContent>
              </Card>
            ) : null}
          </div>

          <Card>
            <CardHeader><CardTitle>Come funziona</CardTitle></CardHeader>
            <CardContent className="flex flex-col gap-3 text-sm text-graphite">
              <p>1. Quando la merce arriva, conta i pezzi e registra il carico qui a sinistra. L&apos;ordine passa a «Ricevuto».</p>
              <p>2. Controlla i numeri, poi premi <span className="font-medium text-blackout">Aggiungi … pezzi su Shopify</span>: i pezzi si sommano a quelli già in negozio, e lì diventano acquistabili.</p>
              <p>3. Se la connessione cade a metà puoi ripremere: MOAI OS non aggiunge mai due volte la stessa riga.</p>
              {!canWrite ? <Notice tone="warn">Per ora MOAI OS può solo leggere Shopify: i carichi si registrano, ma l&apos;invio si attiva quando all&apos;app MOAI OS su Shopify aggiungi il permesso <span className="font-mono">write_inventory</span> e premi «Verifica» in <Link href="/integrations" className="underline">Collegamenti</Link>.</Notice> : null}
              <p>Prodotto Shopify: <span className="font-medium text-blackout">{product.title}</span></p>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}
