import Link from "next/link";
import { PERIODS, type PeriodKey, toInputDate } from "@/lib/periods";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/primitives";
import { cn } from "@/lib/utils";

export function PeriodFilter({ basePath, current, from, to, tz, extra }: { basePath: string; current: PeriodKey; from: Date; to: Date; tz: string; extra?: Record<string, string | undefined> }) {
  const qs = (period: string) => {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(extra ?? {})) if (v) sp.set(k, v);
    sp.set("period", period);
    return `${basePath}?${sp.toString()}`;
  };
  return (
    <div className="flex min-w-0 max-w-full flex-wrap items-center gap-2">
      <div className="flex w-full max-w-full gap-1 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:w-auto md:flex-wrap md:rounded-full md:bg-cloud md:p-1">
        {PERIODS.map((p) => (
          <Link key={p.key} href={qs(p.key)} className={cn("shrink-0 rounded-full px-3 py-1.5 text-xs transition-colors md:py-1", current === p.key ? "bg-blackout text-crocus md:bg-white md:text-blackout md:shadow-sm" : "bg-cloud text-graphite hover:text-blackout md:bg-transparent")}>
            {p.label}
          </Link>
        ))}
      </div>
<details className="group w-full md:hidden">
        <summary className="cursor-pointer list-none text-xs text-graphite underline-offset-4 hover:underline">Scegli le date…</summary>
        <div className="mt-2">      <form action={basePath} className="flex flex-wrap items-center gap-1.5">
        {Object.entries(extra ?? {}).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        <input type="hidden" name="period" value="custom" />
        <Input type="date" name="from" defaultValue={toInputDate(from, tz)} className="h-8 w-[140px] rounded-full text-xs" />
        <span className="text-xs text-graphite">→</span>
        <Input type="date" name="to" defaultValue={toInputDate(to, tz)} className="h-8 w-[140px] rounded-full text-xs" />
        <Button type="submit" variant="outline" size="sm">Applica</Button>
      </form></div>
      </details>
      <div className="hidden md:block">      <form action={basePath} className="flex flex-wrap items-center gap-1">
        {Object.entries(extra ?? {}).map(([k, v]) => (v ? <input key={k} type="hidden" name={k} value={v} /> : null))}
        <input type="hidden" name="period" value="custom" />
        <Input type="date" name="from" defaultValue={toInputDate(from, tz)} className="h-8 w-[140px] rounded-full text-xs" />
        <span className="text-xs text-graphite">→</span>
        <Input type="date" name="to" defaultValue={toInputDate(to, tz)} className="h-8 w-[140px] rounded-full text-xs" />
        <Button type="submit" variant="outline" size="sm">Applica</Button>
      </form></div>
    </div>
  );
}
