import Link from "next/link";
import { ChevronRight, Globe, Store, TrendingUp } from "lucide-react";
import { requireAuth } from "@/server/auth/session";
import { getSalesOverview, type SaleRow } from "@/server/metrics/sales";
import { resolvePeriod } from "@/lib/periods";
import { fmtMoney } from "@/lib/format";
import { Badge, Empty, PageHeader } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export const metadata = { title: "Vendite" };

const CHOICES = [
  { key: "today", label: "Oggi", long: "di oggi" },
  { key: "7d", label: "7 giorni", long: "degli ultimi 7 giorni" },
  { key: "mtd", label: "Mese", long: "del mese" },
  { key: "ytd", label: "Anno", long: "dell'anno" },
] as const;

const STATUS: Record<SaleRow["status"], { label: string; tone: "warn" | "bad" | "muted" } | null> = {
  ok: null,
  toShip: { label: "Da spedire", tone: "warn" },
  receiptMissing: { label: "Scontrino da fare", tone: "warn" },
  refunded: { label: "Rimborsato", tone: "muted" },
};

export default async function SalesPage({ searchParams }: { searchParams: Promise<{ period?: string }> }) {
  const auth = await requireAuth();
  const sp = await searchParams;
  const choice = CHOICES.find((c) => c.key === sp.period) ?? CHOICES[0];
  const tz = auth.timezone;
  const range = resolvePeriod({ period: choice.key }, tz);
  const s = await getSalesOverview(auth.organizationId, range, tz);
  const money = (v: string) => fmtMoney(v, auth.currency);
  const count = s.online.count + s.inPerson.count;

  const dayLabel = (d: Date) => {
    const key = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(d);
    const today = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date());
    const yesterday = new Intl.DateTimeFormat("en-CA", { timeZone: tz }).format(new Date(Date.now() - 86_400_000));
    if (key === today) return "Oggi";
    if (key === yesterday) return "Ieri";
    return new Intl.DateTimeFormat("it-IT", { timeZone: tz, weekday: "long", day: "numeric", month: "long" }).format(d);
  };
  const time = (d: Date) => new Intl.DateTimeFormat("it-IT", { timeZone: tz, hour: "2-digit", minute: "2-digit" }).format(d);
  const groups: Array<{ label: string; rows: SaleRow[] }> = [];
  for (const r of s.recent) {
    const label = dayLabel(r.at);
    if (groups[groups.length - 1]?.label !== label) groups.push({ label, rows: [] });
    groups[groups.length - 1]!.rows.push(r);
  }

  const max = Math.max(0, ...s.days.map((d) => Number(d.amount)));
  const best = s.days.reduce<{ date: string; amount: string } | null>((b, d) => (Number(d.amount) > Number(b?.amount ?? 0) ? d : b), null);
  const shortDay = (iso: string) => new Intl.DateTimeFormat("it-IT", { timeZone: "UTC", day: "numeric", month: "short" }).format(new Date(`${iso}T12:00:00Z`));

  return (
    <div>
      <PageHeader title="Vendite" subtitle="Ordini del sito (Shopify) e vendite di persona (SumUp), al netto dei rimborsi." />

      <nav className="-mt-3 mb-5 flex gap-1.5" aria-label="Periodo">
        {CHOICES.map((c) => (
          <Link key={c.key} href={`/sales?period=${c.key}`} aria-current={c.key === choice.key ? "page" : undefined} className={cn("rounded-full px-3.5 py-1.5 text-[13px] transition-colors", c.key === choice.key ? "bg-blackout text-crocus" : "bg-cloud text-graphite hover:text-blackout")}>
            {c.label}
          </Link>
        ))}
      </nav>

      <section className="theme-ink chevron-pattern relative overflow-hidden rounded-[22px] bg-ink p-6 text-paper">
        <p className="text-[11px] uppercase tracking-[0.22em] text-[#9da2b3]">Venduto {choice.long}</p>
        <p className="mt-2 text-[40px] font-medium leading-none tracking-[-0.04em] tabular">{money(s.total)}</p>
        <p className="mt-2.5 text-sm text-[#bcbfcc]">{count === 0 ? "Nessuna vendita" : `${count} ${count === 1 ? "vendita" : "vendite"}`}{s.average ? ` · media ${money(s.average)}` : ""}</p>

        {s.days.length > 1 ? (
          <div className="mt-6">
            <div className="flex h-20 items-end gap-[2px]" role="img" aria-label={`Venduto per giorno${best ? `; giorno migliore ${shortDay(best.date)} con ${money(best.amount)}` : ""}`}>
              {s.days.map((d) => {
                const v = Number(d.amount);
                const h = max > 0 && v > 0 ? Math.max(4, Math.round((v / max) * 80)) : 2;
                return <div key={d.date} title={`${shortDay(d.date)}: ${money(d.amount)}`} className={cn("min-w-0 flex-1 rounded-t-[4px]", v > 0 ? "bg-paper" : "bg-paper/15")} style={{ height: `${h}px` }} />;
              })}
            </div>
            <div className="mt-1.5 flex justify-between text-[10px] text-[#9da2b3]">
              <span>{shortDay(s.days[0]!.date)}</span>
              {best ? <span>migliore: {shortDay(best.date)} · {money(best.amount)}</span> : null}
              <span>{shortDay(s.days[s.days.length - 1]!.date)}</span>
            </div>
          </div>
        ) : null}
      </section>

      <section className="mt-3 grid grid-cols-2 gap-3">
        <Link href="/orders" className="surface rounded-[18px] border border-[var(--hairline)] p-4">
          <span className="flex items-center gap-1.5 text-xs text-graphite"><Globe className="h-3.5 w-3.5" strokeWidth={1.75} /> Online</span>
          <span className="mt-1 block text-xl font-medium tracking-[-0.03em] tabular">{money(s.online.amount)}</span>
          <span className="block text-[11px] text-space">{s.online.count} {s.online.count === 1 ? "ordine" : "ordini"}</span>
        </Link>
        <Link href="/receipts" className="surface rounded-[18px] border border-[var(--hairline)] p-4">
          <span className="flex items-center gap-1.5 text-xs text-graphite"><Store className="h-3.5 w-3.5" strokeWidth={1.75} /> Di persona</span>
          <span className="mt-1 block text-xl font-medium tracking-[-0.03em] tabular">{money(s.inPerson.amount)}</span>
          <span className="block text-[11px] text-space">{s.inPerson.count} {s.inPerson.count === 1 ? "vendita" : "vendite"} SumUp</span>
        </Link>
      </section>

      <section className="mt-7">
        <h2 className="mb-2 text-sm font-medium">Ultime vendite</h2>
        {groups.length === 0 ? (
          <Empty title="Nessuna vendita in questo periodo" icon={<TrendingUp className="h-4 w-4" />}>Prova un periodo più lungo.</Empty>
        ) : (
          <div className="flex flex-col gap-5">
            {groups.map((g) => (
              <div key={g.label}>
                <p className="mb-1.5 px-1 text-[11px] font-medium uppercase tracking-[0.12em] text-space first-letter:uppercase">{g.label}</p>
                <div className="surface divide-y divide-smoke/70 overflow-hidden rounded-[18px] border border-[var(--hairline)]">
                  {g.rows.map((r) => {
                    const st = STATUS[r.status];
                    const Icon = r.channel === "online" ? Globe : Store;
                    return (
                      <Link key={r.id} href={r.href} className="flex items-center gap-3 px-4 py-3 transition-colors hover:bg-cloud/60 active:bg-cloud">
                        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-cloud text-graphite"><Icon className="h-4 w-4" strokeWidth={1.75} /></span>
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-sm font-medium">{r.title}</span>
                          <span className="block truncate text-xs text-graphite">{time(r.at)}{r.detail ? ` · ${r.detail}` : ""}</span>
                        </span>
                        <span className="flex shrink-0 flex-col items-end gap-1">
                          <span className={cn("text-sm font-medium tabular", r.refund && "text-graphite")}>{r.refund ? "−" : ""}{money(r.amount)}</span>
                          {st ? <Badge tone={st.tone}>{st.label}</Badge> : null}
                        </span>
                        <ChevronRight className="hidden h-4 w-4 shrink-0 text-steel sm:block" />
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
            {s.recent.length >= 40 ? <p className="px-1 text-xs text-space">Mostro le 40 più recenti. Il totale in alto conta tutte quelle del periodo.</p> : null}
          </div>
        )}
      </section>
    </div>
  );
}
