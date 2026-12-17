import { useEffect, useRef, useState, type ReactNode } from "react";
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
    {open && !disabled && <div role="menu" aria-label={label}
      className={`absolute right-0 z-40 min-w-52 max-w-[85vw] overflow-hidden rounded-lg border border-outline-variant bg-surface shadow-md ${primary ? "bottom-full mb-2 lg:bottom-auto lg:top-full lg:mb-0 lg:mt-2" : "top-full mt-2"}`}
      onClick={() => setOpen(false)}>{children}</div>}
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

