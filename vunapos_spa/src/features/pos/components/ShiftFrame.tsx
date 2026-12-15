import type { InputHTMLAttributes, ReactNode } from "react";
import { useEffect, useRef } from "react";
import { Banknote, CreditCard, Wallet } from "lucide-react";
import logo from "../../../../../vunapos/public/logo.png";

export function ShiftDialog({ label, children, onDismiss, embedded = false }: {
  label: string; children: ReactNode; onDismiss?: () => void; embedded?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    if (typeof node.showModal === "function") node.showModal();
    else node.setAttribute("open", "");
    return () => node.close?.();
  }, [embedded]);
  if (embedded) return <div className="shift-theme grid flex-1 items-center-safe overflow-y-auto bg-background p-4">{children}</div>;
  return <dialog ref={ref} aria-label={label} onCancel={event => { event.preventDefault(); onDismiss?.(); }}
    className="shift-theme fixed inset-0 m-auto w-[calc(100%-2rem)] max-w-2xl max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-xl bg-transparent text-on-surface backdrop:bg-black/45 backdrop:backdrop-blur-sm">
    {children}
  </dialog>;
}

export function ShiftFrame({
  title,
  description,
  cashier,
  back,
  children,
  footer,
  stickyFooter = false,
  compact = false,
}: {
  title: string;
  description: string;
  cashier?: string;
  back?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  stickyFooter?: boolean;
  compact?: boolean;
}) {
  return (
    <div
      className={`shift-theme mx-auto w-full rounded-xl border border-outline-variant bg-surface text-sm text-on-surface ${compact ? "max-w-2xl" : "max-w-5xl"}`}
    >
      <header className="flex items-center justify-between gap-4 border-b border-outline-variant px-5 py-3 sm:px-8">
        <img src={logo} alt="VunaPOS" className="size-11 object-contain" />
        {cashier && (
          <div className="min-w-0 text-right">
            <p className="break-words font-semibold">{cashier}</p>
            <p className="text-xs text-on-surface-variant">Cashier</p>
          </div>
        )}
      </header>
      <div className="space-y-6 p-5 sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-3xl font-semibold tracking-tight">{title}</h1>
            <p className="mt-2 text-on-surface-variant">{description}</p>
          </div>
          {back}
        </div>
        {children}
      </div>
      {footer && (
        <footer
          className={`flex flex-wrap items-center justify-between gap-3 border-t border-outline-variant px-5 py-4 sm:px-8 ${stickyFooter ? "sticky bottom-0 z-10 rounded-b-xl bg-surface" : ""}`}
        >
          {footer}
        </footer>
      )}
    </div>
  );
}

export function ShiftSummary({
  title,
  label,
  total,
  children,
}: {
  title: string;
  label: string;
  total: string;
  children: ReactNode;
}) {
  return (
    <aside className="min-w-0 self-start rounded-xl border border-outline-variant bg-surface-container-low p-5 tabular-nums">
      <h2 className="font-semibold">{title}</h2>
      <p className="mt-5 text-xs text-on-surface-variant">{label}</p>
      <p className="mt-1 break-words text-2xl font-semibold">{total}</p>
      <dl className="mt-5 space-y-2 border-t border-outline-variant pt-4">
        {children}
      </dl>
    </aside>
  );
}

export function ShiftMetric({
  label,
  value,
}: {
  label: string;
  value: ReactNode;
}) {
  return (
    <div className="flex flex-wrap justify-between gap-x-3">
      <dt className="text-on-surface-variant">{label}</dt>
      <dd className="font-medium">{value}</dd>
    </div>
  );
}

export function ShiftMoneyInput({
  currency,
  fill = false,
  ...props
}: InputHTMLAttributes<HTMLInputElement> & {
  currency?: string;
  fill?: boolean;
}) {
  return (
    <label
      className={`flex h-11 max-w-full items-center gap-1 rounded-md border border-outline-variant bg-surface px-2 focus-within:outline-2 focus-within:outline-primary ${fill ? "w-full" : "w-36"}`}
    >
      <span aria-hidden="true" className="text-xs text-on-surface-variant">
        {currency}
      </span>
      <input
        {...props}
        className="min-w-0 flex-1 [appearance:textfield] text-right font-medium tabular-nums focus-visible:!outline-none [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
      />
    </label>
  );
}

export function ShiftBalanceList({ children }: { children: ReactNode }) {
  return <div className="h-78 space-y-2 overflow-y-auto">{children}</div>;
}

export function ShiftBalanceCard({
  name,
  type,
  detail,
  children,
}: {
  name: string;
  type?: string;
  detail?: ReactNode;
  children: ReactNode;
}) {
  const kind =
    type || (name.toLowerCase().includes("cash") ? "Cash" : "General");
  const Icon =
    kind === "Cash" ? Banknote : kind === "Bank" ? CreditCard : Wallet;
  return (
    <div className="grid min-h-14 grid-cols-[auto_minmax(0,1fr)_46%] items-center gap-2 rounded-lg border border-outline-variant bg-surface-container-low px-3 py-1">
      <Icon
        aria-hidden="true"
        className={`size-5 ${kind === "Cash" ? "text-secondary" : kind === "Bank" ? "text-primary" : "text-on-surface-variant"}`}
      />
      <div className="break-words">
        <p className="text-sm font-medium">{name}</p>
        {detail && (
          <div className="text-xs text-on-surface-variant">{detail}</div>
        )}
      </div>
      {children}
    </div>
  );
}
