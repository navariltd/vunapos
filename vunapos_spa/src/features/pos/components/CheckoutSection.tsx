import { useId, useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";

/** One set of fields: collapsible on compact checkouts, always visible on desktop. */
export function CheckoutSection({ title, subtitle, forceOpen = false, className = "", contentClassName = "", children }: {
  title: string; subtitle?: string; forceOpen?: boolean; className?: string; contentClassName?: string; children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const expanded = open || forceOpen;
  return <section className={className}>
    <button type="button" aria-expanded={expanded} aria-controls={id}
      onClick={() => setOpen(!open)}
      className="flex min-h-11 w-full items-center justify-between gap-3 py-3 text-left lg:hidden">
      <span className="min-w-0">
        <span className="block text-sm font-semibold text-on-surface">{title}</span>
        {subtitle && <span className="block text-xs text-on-surface-variant [overflow-wrap:anywhere]">{subtitle}</span>}
      </span>
      <ChevronDown aria-hidden="true" className={`size-4 shrink-0 transition-transform ${expanded ? "rotate-180" : ""}`} />
    </button>
    <div id={id} className={`${expanded ? "block" : "hidden"} lg:block lg:min-h-0 lg:flex-1 ${contentClassName}`}>{children}</div>
  </section>;
}
