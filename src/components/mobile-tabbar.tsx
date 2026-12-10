"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { Bell, Home, Menu, Sparkles, TrendingUp, type LucideIcon } from "lucide-react";
import { isActive } from "./sidebar-nav";
import { cn } from "@/lib/utils";

const TABS: Array<{ href: string; label: string; icon: LucideIcon }> = [
  { href: "/", label: "Oggi", icon: Home },
  { href: "/sales", label: "Vendite", icon: TrendingUp },
  { href: "/assistant", label: "Assistente", icon: Sparkles },
  { href: "/alerts", label: "Avvisi", icon: Bell },
];

/** Phone navigation: the four things used on the go, plus "Altro" for the full menu. Hidden from md up. */
export function MobileTabBar({ badges, onMore }: { badges?: Partial<Record<string, number>>; onMore: () => void }) {
  const pathname = usePathname();
  const onTab = TABS.some((t) => isActive(pathname, t.href));
  const item = "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 pt-2 pb-1.5 text-[10.5px] transition-colors";
  return (
    <nav aria-label="Navigazione principale" className="safe-bottom fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.08] bg-[var(--sidebar)] text-[#9da2b3] print:hidden md:hidden">
      <div className="mx-auto flex h-[60px] max-w-lg">
        {TABS.map((t) => {
          const active = isActive(pathname, t.href);
          const badge = badges?.[t.href] ?? 0;
          return (
            <Link key={t.href} href={t.href} aria-current={active ? "page" : undefined} className={cn(item, active ? "text-[#eae7e7]" : "active:text-[#eae7e7]")}>
              <span className={cn("relative flex h-7 w-12 items-center justify-center rounded-full transition-colors", active && "bg-white/[0.1]")}>
                <t.icon className="h-[20px] w-[20px]" strokeWidth={active ? 2 : 1.6} />
                {badge ? <span className="absolute -top-0.5 right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-bad px-1 text-[9px] font-medium text-[#fff] tabular">{badge > 9 ? "9+" : badge}</span> : null}
              </span>
              <span className="truncate">{t.label}</span>
            </Link>
          );
        })}
        <button type="button" onClick={onMore} className={cn(item, !onTab ? "text-[#eae7e7]" : "active:text-[#eae7e7]")}>
          <span className={cn("flex h-7 w-12 items-center justify-center rounded-full", !onTab && "bg-white/[0.1]")}><Menu className="h-[20px] w-[20px]" strokeWidth={!onTab ? 2 : 1.6} /></span>
          <span>Altro</span>
        </button>
      </div>
    </nav>
  );
}
