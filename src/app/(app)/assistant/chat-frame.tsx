"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { ArrowUp, ChevronLeft, Loader2, MoreHorizontal } from "lucide-react";
import { useFormStatus } from "react-dom";
import { cn } from "@/lib/utils";

export type FrameLink = { href: string; label: string; badge?: number };

/**
 * The box the assistant lives in. On the Mac it is a normal card; on a phone (.chat-viewport in
 * globals.css) it fills the screen between the status bar and the tab bar, with its own top bar,
 * and shrinks to the visible area while the iOS keyboard is open.
 */
export function ChatFrame({ title, back, links, action, className, children }: { title: string; back?: string; links: FrameLink[]; action?: React.ReactNode; className?: string; children: React.ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  const [menu, setMenu] = useState(false);

  useEffect(() => {
    const vv = window.visualViewport;
    const el = ref.current;
    if (!vv || !el) return;
    const sync = () => {
      const f = document.activeElement;
      const typing = f instanceof HTMLInputElement || f instanceof HTMLTextAreaElement;
      const full = Math.max(window.innerHeight, document.documentElement.clientHeight);
      el.toggleAttribute("data-keyboard", typing && vv.scale < 1.05 && full - vv.height > 120);
      el.style.setProperty("--vv-top", `${vv.offsetTop}px`);
      el.style.setProperty("--vv-height", `${vv.height}px`);
    };
    sync();
    vv.addEventListener("resize", sync);
    vv.addEventListener("scroll", sync);
    return () => {
      vv.removeEventListener("resize", sync);
      vv.removeEventListener("scroll", sync);
    };
  }, []);

  const pending = links.reduce((n, l) => n + (l.badge ?? 0), 0);
  return (
    <div ref={ref} className={cn("chat-viewport flex flex-col overflow-hidden", className)}>
      <div className="safe-top relative z-10 shrink-0 bg-[var(--sidebar)] text-[#eae7e7] md:hidden">
        <div className="flex h-[52px] items-center gap-1 px-2">
          {back ? (
            <Link href={back} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full active:bg-white/10" aria-label="Tutte le conversazioni"><ChevronLeft className="h-6 w-6" strokeWidth={1.75} /></Link>
          ) : null}
          <p className={cn("min-w-0 flex-1 truncate text-[15px] font-medium", back ? "text-center" : "pl-2")}>{title}</p>
          <button type="button" onClick={() => setMenu((v) => !v)} className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-full active:bg-white/10" aria-label="Altre opzioni" aria-expanded={menu}>
            <MoreHorizontal className="h-5 w-5" />
            {pending ? <span className="absolute right-2 top-2 h-2 w-2 rounded-full bg-[#e0a458]" /> : null}
          </button>
        </div>
        {menu ? (
          <>
            <button type="button" className="fixed inset-0 cursor-default" onClick={() => setMenu(false)} aria-label="Chiudi menu" />
            <div className="absolute right-3 top-full z-10 mt-1 w-60 overflow-hidden rounded-2xl border border-[var(--hairline)] bg-white py-1 text-blackout shadow-float">
              {links.map((l) => (
                <Link key={l.href} href={l.href} className="flex min-h-11 items-center justify-between px-4 text-[15px] active:bg-cloud">
                  {l.label}
                  {l.badge ? <span className="rounded-full bg-warn-bg px-2 text-xs font-medium text-warn">{l.badge}</span> : null}
                </Link>
              ))}
              {action}
            </div>
          </>
        ) : null}
      </div>
      {children}
    </div>
  );
}

function SendButton({ disabled }: { disabled?: boolean }) {
  const { pending } = useFormStatus();
  return (
    <button type="submit" disabled={disabled || pending} className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-blackout text-crocus disabled:opacity-40" aria-label="Invia">
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <ArrowUp className="h-[18px] w-[18px]" />}
    </button>
  );
}

/** Phone landing: the message box pinned at the bottom; sending starts a new conversation. */
export function StartComposer({ action, disabled }: { action: (f: FormData) => Promise<void>; disabled: boolean }) {
  const [text, setText] = useState("");
  return (
    <form action={action} className="m-2 flex shrink-0 items-center gap-2 rounded-[24px] border border-smoke bg-white p-1.5 pl-4 focus-within:border-steel">
      <input name="prompt" value={text} onChange={(e) => setText(e.target.value)} disabled={disabled} autoComplete="off" enterKeyHint="send" aria-label="Messaggio per l'assistente" placeholder={disabled ? "Assistente non configurato" : "Scrivi all'assistente…"} className="h-10 min-w-0 flex-1 bg-transparent text-blackout outline-none placeholder:text-space" />
      <SendButton disabled={disabled || !text.trim()} />
    </form>
  );
}
