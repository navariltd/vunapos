import { useEffect, useRef, useState } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";

/** Sales-style tab strip: reveal the selected tab and hint at offscreen destinations. */
export function ScrollableTabs({ label, active, tabs, onSelect }: {
  label: string; active: string; tabs: { id: string; label: string }[]; onSelect: (id: string) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [edges, setEdges] = useState({ left: false, right: false });
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const measure = () => setEdges({ left: node.scrollLeft > 1, right: node.scrollLeft + node.clientWidth < node.scrollWidth - 1 });
    const reveal = () => {
      const selected = node.querySelector<HTMLElement>('[aria-selected="true"]');
      if (selected && node.clientWidth) {
        const bounds = node.getBoundingClientRect(), item = selected.getBoundingClientRect();
        if (item.left < bounds.left) node.scrollLeft += item.left - bounds.left;
        else if (item.right > bounds.right) node.scrollLeft += item.right - bounds.right;
      }
      measure();
    };
    reveal();
    const observer = typeof ResizeObserver !== "undefined" ? new ResizeObserver(reveal) : null;
    observer?.observe(node);
    window.addEventListener("resize", reveal);
    node.addEventListener("scroll", measure);
    return () => { observer?.disconnect(); window.removeEventListener("resize", reveal); node.removeEventListener("scroll", measure); };
  }, [active, tabs.length]);
  return <div className="flex h-12 min-w-0 items-center border-b border-outline-variant bg-surface">
    <button type="button" aria-label="Scroll tabs left" disabled={!edges.left} className="grid size-11 shrink-0 place-items-center disabled:opacity-30 lg:hidden" onClick={() => ref.current?.scrollBy({ left: -220, behavior: "smooth" })}><ChevronLeft size={20}/></button>
    <div ref={ref} role="tablist" aria-label={label} className="flex min-w-0 flex-1 overflow-x-auto">
      {tabs.map(tab => <button key={tab.id} type="button" role="tab" aria-selected={active === tab.id} onClick={() => onSelect(tab.id)} className={`min-h-12 shrink-0 whitespace-nowrap border-b-2 px-5 text-sm font-medium focus-visible:outline-primary ${active === tab.id ? "border-primary text-primary" : "border-transparent text-on-surface-variant hover:text-primary"}`}>{tab.label}</button>)}
    </div>
    <button type="button" aria-label="Scroll tabs right" disabled={!edges.right} className="grid size-11 shrink-0 place-items-center disabled:opacity-30 lg:hidden" onClick={() => ref.current?.scrollBy({ left: 220, behavior: "smooth" })}><ChevronRight size={20}/></button>
  </div>;
}
