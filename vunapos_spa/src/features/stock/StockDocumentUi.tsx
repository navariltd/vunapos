import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, MoreHorizontal } from "lucide-react";
import { Button } from "../../components/ui/Button";
import "./stockDocument.css";

export type StockTransition = { action: string; next_state: string };

/** Shared by requests, entries and receipts; eligibility remains server-owned. */
export function StockActionMenu({ actions, disabled, onChoose }: {
  actions: StockTransition[]; disabled?: boolean; onChoose: (action: StockTransition) => void;
}) {
  return actions.length ? <StockMenu label="Actions" primary disabled={disabled}>
    {actions.map(action => <button key={action.action} type="button" role="menuitem"
      className="min-h-11 w-full px-4 py-2 text-left text-sm hover:bg-surface-container focus-visible:outline-primary"
      onClick={() => onChoose(action)}>
      {action.action}<span className="block text-xs text-on-surface-variant">{action.next_state}</span>
    </button>)}
  </StockMenu> : null;
}

export function StockMenu({ label = "More actions", primary, disabled, children }: {
  label?: string; primary?: boolean; disabled?: boolean; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);
  const menu = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (!open || disabled) return;
    const position = () => {
      const anchor = root.current?.getBoundingClientRect();
      const panel = menu.current;
      if (!anchor || !panel) return;
      const viewport = window.visualViewport;
      const top = (viewport?.offsetTop ?? 0) + 12;
      const left = (viewport?.offsetLeft ?? 0) + 12;
      const bottom = top + (viewport?.height ?? window.innerHeight) - 24;
      const width = Math.max(0, Math.min(320, (viewport?.width ?? window.innerWidth) - 24));
      const above = Math.max(0, Math.min(anchor.top - 8, bottom) - top);
      const below = Math.max(0, bottom - Math.max(anchor.bottom + 8, top));
      const upward = primary && window.innerWidth < 1024 ? above >= below : below < 240 && above > below;
      Object.assign(panel.style, {
        width: `${width}px`,
        left: `${Math.max(left, Math.min(anchor.right - width, left + (viewport?.width ?? window.innerWidth) - 24 - width))}px`,
        top: upward ? "auto" : `${Math.max(top, anchor.bottom + 8)}px`,
        bottom: upward ? `${window.innerHeight - Math.min(bottom, anchor.top - 8)}px` : "auto",
        maxHeight: `${upward ? above : below}px`,
      });
    };
    position();
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    window.visualViewport?.addEventListener("resize", position);
    window.visualViewport?.addEventListener("scroll", position);
    return () => {
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
      window.visualViewport?.removeEventListener("resize", position);
      window.visualViewport?.removeEventListener("scroll", position);
    };
  }, [open, disabled, primary]);
  useEffect(() => {
    if (!open) return;
    const dismiss = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const escape = (e: KeyboardEvent) => { if (e.key === "Escape") { setOpen(false); root.current?.querySelector("button")?.focus(); } };
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", dismiss); document.removeEventListener("keydown", escape); };
  }, [open]);
  return <div ref={root} className="relative">
    <Button variant={primary ? "primary" : "ghost"} aria-label={label} aria-haspopup="menu" aria-expanded={open}
      disabled={disabled} onClick={() => setOpen(!open)}>
      {primary ? <>{label}<ChevronDown className="ml-2 size-4" /></> : <MoreHorizontal className="size-5" />}
    </Button>
    {open && !disabled && <>
      {primary && <button type="button" aria-label="Close actions menu" tabIndex={-1}
        className="fixed inset-0 z-40 cursor-default bg-scrim/40"
        onClick={() => { setOpen(false); root.current?.querySelector("button")?.focus(); }} />}
      <div ref={menu} role="menu" aria-label={label}
        className="fixed z-50 overflow-y-auto overscroll-contain rounded-xl border border-outline-variant bg-surface-container-high p-1 shadow-lg"
        onClick={() => setOpen(false)}>{children}</div>
    </>}
  </div>;
}

export function StockDocumentActions({ children }: { children: ReactNode }) {
  return <div className="stock-document-actions flex flex-wrap justify-end gap-2 border-outline-variant bg-surface p-3 lg:p-0">{children}</div>;
}

export function StockAdditionalInfo({ children }: { children: ReactNode }) {
  return <details className="border-t border-outline-variant py-4">
    <summary className="cursor-pointer text-sm font-semibold focus-visible:outline-primary">Additional information</summary>
    <dl className="mt-3 grid gap-3 text-sm text-on-surface-variant sm:grid-cols-2">{children}</dl>
  </details>;
}

export function StockWarehouseRoute({ source, transit, destination }: { source?: string; transit?: string; destination?: string }) {
  if (!source && !transit && !destination) return null;
  return <dl className="grid gap-4 rounded-lg bg-surface-container-low p-4 sm:grid-cols-3">
    {[["Source warehouse", source], ["Transit warehouse", transit], ["Destination warehouse", destination]].filter(([, value]) => value).map(([label, value]) =>
      <div key={label}><dt className="text-xs text-on-surface-variant">{label}</dt><dd className="mt-1 break-words text-sm font-medium">{value}</dd></div>)}
  </dl>;
}

