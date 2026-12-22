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
  useEffect(() => {
    const dialog = ref.current;
    const viewport = window.visualViewport;
    if (!dialog || !viewport) return;
    const phone = window.matchMedia("(max-width: 639px)");
    const syncViewport = () => {
      // Leave pinch zoom and desktop dialogs under browser control.
      if (!phone.matches || viewport.scale !== 1) {
        dialog.style.removeProperty("--shift-visible-height");
        dialog.removeAttribute("data-keyboard-open");
        return;
      }
      dialog.style.setProperty("--shift-visible-height", `${viewport.height}px`);
      // Shrink the scroll window for the input, not the page containing the footer.
      dialog.toggleAttribute("data-keyboard-open", window.innerHeight - viewport.height > 80);
      const field = document.activeElement;
      if (field instanceof HTMLInputElement && dialog.contains(field)) {
        field.scrollIntoView({ block: "nearest", inline: "nearest", behavior: "instant" });
      }
    };
    syncViewport();
    viewport.addEventListener("resize", syncViewport);
    return () => {
      viewport.removeEventListener("resize", syncViewport);
      dialog.style.removeProperty("--shift-visible-height");
      dialog.removeAttribute("data-keyboard-open");
    };
  }, [embedded]);
  if (embedded) return <div className="shift-theme grid flex-1 overflow-y-auto bg-background sm:items-center-safe sm:p-4">{children}</div>;
  return <dialog ref={ref} aria-label={label} onCancel={event => { event.preventDefault(); onDismiss?.(); }}
    className="shift-theme group/shift fixed inset-0 m-auto h-[var(--shift-visible-height,100dvh)] max-h-dvh w-full max-w-full overflow-y-auto bg-surface text-on-surface max-sm:bottom-auto max-sm:scroll-pb-20 max-sm:data-[keyboard-open]:scroll-pb-4 max-sm:scroll-pt-6 backdrop:bg-black/45 backdrop:backdrop-blur-sm sm:h-auto sm:max-h-[calc(100dvh-2rem)] sm:w-[calc(100%-2rem)] sm:max-w-2xl sm:rounded-xl sm:bg-transparent">
    {children}
  </dialog>;
}

export function ShiftFrame({
  title,
  description,
  hideMobileDescription = false,
  cashier,
  back,
  children,
  footer,
  stickyFooter = false,
  compact = false,
}: {
  title: string;
  description: string;
  hideMobileDescription?: boolean;
  cashier?: string;
  back?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  stickyFooter?: boolean;
  compact?: boolean;
}) {
  return (
    <div
      className={`shift-theme mx-auto flex min-h-full w-full flex-col bg-surface text-sm text-on-surface group-data-[keyboard-open]/shift:min-h-dvh sm:block sm:min-h-0 sm:rounded-xl sm:border sm:border-outline-variant ${compact ? "max-w-2xl" : "max-w-5xl"}`}
    >
      <header className="flex items-center justify-between gap-4 border-b border-outline-variant px-4 py-2 sm:px-8 sm:py-3">
        <img src={logo} alt="VunaPOS" className="size-8 object-contain sm:size-11" />
        {cashier && (
          <div className="min-w-0 text-right">
            <p className="break-words font-semibold">{cashier}</p>
            <p className="text-xs text-on-surface-variant">Cashier</p>
          </div>
        )}
      </header>
      <div className="grow space-y-4 p-4 sm:space-y-6 sm:p-8">
        <div className="flex items-center justify-between gap-3 sm:flex-wrap">
          <div className="min-w-0">
            <h1 className="text-2xl font-semibold tracking-tight sm:text-3xl">{title}</h1>
            <p className={`mt-1 text-on-surface-variant sm:mt-2 ${hideMobileDescription ? "hidden sm:block" : ""}`}>{description}</p>
          </div>
          {back}
        </div>
        {children}
      </div>
      {footer && (
        <footer
          className={`flex flex-wrap items-center justify-between gap-3 border-t border-outline-variant px-4 pt-3 pb-[max(.75rem,env(safe-area-inset-bottom))] sm:px-8 sm:py-4 ${stickyFooter ? "sticky bottom-0 z-10 bg-surface group-data-[keyboard-open]/shift:static group-data-[keyboard-open]/shift:invisible sm:rounded-b-xl" : ""}`}
        >
          {footer}
        </footer>
      )}
    </div>
  );
}

export function ShiftProfileField({ value, controlId, children }: {
  value?: string; controlId?: string; children?: ReactNode;
}) {
  const Label = controlId ? "label" : "span";
  return (
    <div className={`group relative max-sm:[&>div]:mt-0 ${!value ? "max-sm:[&:not(:focus-within)_button>span.truncate]:invisible" : ""}`}>
      <Label htmlFor={controlId} className={`pointer-events-none absolute left-2 z-10 -translate-y-1/2 px-1 sm:static sm:pointer-events-auto sm:translate-y-0 sm:p-0 sm:text-sm sm:font-medium ${value ? "top-0 bg-surface text-xs text-on-surface-variant" : "top-1/2 text-sm group-focus-within:top-0 group-focus-within:bg-surface group-focus-within:text-xs"}`}>
        POS Profile
      </Label>
      {children ?? <p className="min-h-11 rounded-md border border-outline-variant p-3 sm:mt-2">{value}</p>}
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
      className={`flex h-11 max-w-full items-center gap-1 rounded-md border border-outline-variant bg-surface px-2 focus-within:outline-2 focus-within:outline-primary max-sm:focus-within:-outline-offset-2 ${fill ? "w-full" : "w-36"} ${props["aria-invalid"] === true ? "!border-error focus-within:!outline-error" : ""}`}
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
  return <div className="space-y-2 sm:h-[clamp(9rem,38dvh,19.5rem)] sm:overflow-y-auto">{children}</div>;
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
    <div className="group/balance flex min-w-0 flex-col px-0.5 pb-0.5 sm:grid sm:min-h-14 sm:grid-cols-[auto_minmax(0,1fr)_46%] sm:items-center sm:gap-2 sm:rounded-lg sm:border sm:border-outline-variant sm:bg-surface-container-low sm:px-3 sm:py-1">
      <Icon
        aria-hidden="true"
        className={`hidden size-5 sm:block ${kind === "Cash" ? "text-secondary" : kind === "Bank" ? "text-primary" : "text-on-surface-variant"}`}
      />
      <div className="contents break-words sm:block">
        <p className="pointer-events-none relative z-[1] mx-2 -mb-2 self-start bg-surface px-1 text-xs font-bold sm:font-medium text-on-surface-variant max-sm:group-focus-within/balance:text-primary sm:static sm:m-0 sm:bg-transparent sm:p-0 sm:text-sm sm:text-on-surface">{name}</p>
        {type && type !== name && <p className="hidden text-xs text-on-surface-variant sm:block">{type}</p>}
        {detail && (
          <div className="order-last px-2 pt-1 text-xs text-on-surface-variant sm:p-0">{detail}</div>
        )}
      </div>
      {children}
    </div>
  );
}
