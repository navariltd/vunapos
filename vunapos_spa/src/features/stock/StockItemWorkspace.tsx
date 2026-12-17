import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "../../components/ui/Button";
import { SellingWorkspace } from "../pos/components/SellingWorkspace";
import { CartHeader } from "../pos/components/CartHeader";
import { BarcodeScannerDialog } from "../pos/components/BarcodeScannerDialog";
import type { ItemDTO } from "../pos/types";
import type { CatalogueView } from "../pos/components/ItemSearch";

/** Presentation only. The stock editor owns its isolated, unconfirmed selection. */
export function StockItemWorkspace({ title, warehouse, items, loading, error, query, onQuery, onAdd, onScan, onCancel, onConfirm, count, children, disabled = false, pagination }: {
  title: string; warehouse: string; items: ItemDTO[]; loading: boolean; error?: string;
  query: string; onQuery: (value: string) => void; onAdd: (item: ItemDTO) => void;
  onScan: (value: string) => Promise<void>; onCancel: () => void; onConfirm: () => void;
  count: number; children: ReactNode; disabled?: boolean;
  pagination?: {loading:boolean;hasMore:boolean;error:string;loadMore:()=>void};
}) {
  const [view, setView] = useState<CatalogueView>("grid");
  const [scanner, setScanner] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [wide, setWide] = useState(() => window.matchMedia("(min-width: 1280px)").matches);
  useEffect(() => {
    const media = window.matchMedia("(min-width: 1280px)");
    const update = () => setWide(media.matches);
    media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  useEffect(() => {
    const escape = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== "Escape" || document.querySelector('dialog[open], [role="listbox"]') || scanner) return;
      event.preventDefault();
      if (cartOpen) setCartOpen(false);
      else if (!disabled) onCancel();
    };
    window.addEventListener("keydown", escape);
    return () => window.removeEventListener("keydown", escape);
  }, [cartOpen, scanner, disabled, onCancel]);
  const cart = <div className="flex min-h-0 flex-1 flex-col">
    <div data-pos-scroll className="min-h-0 flex-1 overflow-y-auto px-4">{children}{!count && <p className="py-10 text-center text-sm text-on-surface-variant">Select an item or scan a barcode to begin.</p>}</div>
    <footer className="shrink-0 space-y-2 border-t border-outline-variant p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
      <Button data-review-checkout className="w-full" disabled={disabled} onClick={onConfirm}>Confirm items</Button>
    </footer>
  </div>;
  return <main data-focused-workflow className="retail-theme fixed inset-0 z-40 flex min-h-0 flex-col bg-surface text-on-surface">
    <header className="flex shrink-0 items-center gap-3 px-4 pb-3 pt-[max(.75rem,env(safe-area-inset-top))]">
      <button type="button" aria-label="Cancel item selection" disabled={disabled} onClick={onCancel} className="grid size-11 shrink-0 place-items-center rounded-lg hover:bg-surface-container"><ArrowLeft size={20}/></button>
      <div className="min-w-0"><h1 className="text-lg font-semibold">{title}</h1><p className="text-sm text-on-surface-variant">{warehouse}</p></div>
    </header>
    {error && <p role="alert" className="shrink-0 bg-error-container px-4 py-2 text-sm text-on-error-container">{error}</p>}
    <SellingWorkspace className="!pb-0" cartButtonClassName="!bottom-[max(1rem,env(safe-area-inset-bottom))]" shortcutActions={[["F8", "Confirm items"]]} hidePricing ignoreStock items={items} isLoading={loading} query={query} onQueryChange={onQuery} view={view} onViewChange={setView}
      catalogueFooter={pagination && <CataloguePageEnd {...pagination}/>}
      onAddItem={item => { if (!disabled) onAdd(item); }} onScan={value => void onScan(value)} scannerEnabled={!scanner && !disabled} onOpenCamera={() => setScanner(true)}
      mobileCart={!wide ? cart : undefined} cartQuantity={count} mobileCartOpen={cartOpen} onMobileCartOpenChange={setCartOpen}>
      <aside className="hidden min-h-0 flex-col border-l border-outline-variant bg-surface xl:flex">{wide && <><CartHeader lines={count}/>{cart}</>}</aside>
    </SellingWorkspace>
    {scanner && <BarcodeScannerDialog open onClose={() => setScanner(false)} onDetected={value => void onScan(value)}/>}
  </main>;
}

function CataloguePageEnd({loading,hasMore,error,loadMore}:{loading:boolean;hasMore:boolean;error:string;loadMore:()=>void}) {
  const end=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(loading||error||!hasMore||!end.current||typeof IntersectionObserver==="undefined")return;
    const observer=new IntersectionObserver(entries=>{if(entries.some(entry=>entry.isIntersecting))loadMore();},
      {root:end.current.closest("[data-pos-scroll]"),rootMargin:"240px"});
    observer.observe(end.current);return ()=>observer.disconnect();
  },[loading,hasMore,error,loadMore]);
  return <div ref={end} className="py-3 text-center text-sm text-on-surface-variant">
    {error && <p role="alert">{error}</p>}
    {loading ? <span role="status">Loading items…</span> : (hasMore || error) ? <Button variant="outline" onClick={loadMore}>{error?"Retry":"Load more"}</Button> : null}
  </div>;
}

export function StockSelectedItems({ rows }: { rows: { key: string; name: string; code: string; qty: string | number; uom: string }[] }) {
  if (!rows.length) return <p className="py-4 text-sm text-on-surface-variant">No items added yet.</p>;
  return <table className="block w-full text-left text-sm md:table">
    <thead className="hidden border-b border-outline-variant text-xs text-on-surface-variant md:table-header-group"><tr><th className="py-2 font-normal">Item</th><th className="py-2 text-right font-normal">Quantity</th><th className="py-2 pl-4 font-normal">UOM</th></tr></thead>
    <tbody className="block divide-y divide-outline-variant md:table-row-group">{rows.map(row => <tr key={row.key} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-center gap-2 py-3 md:table-row">
      <td className="min-w-0 md:py-3"><span className="block font-medium [overflow-wrap:anywhere]">{row.name}</span><span className="text-xs text-on-surface-variant">{row.code}</span></td>
      <td className="text-right tabular-nums">{row.qty}</td><td className="max-w-28 break-words text-on-surface-variant md:pl-4">{row.uom}</td>
    </tr>)}</tbody>
  </table>;
}
