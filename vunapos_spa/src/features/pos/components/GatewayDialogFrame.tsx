import { useEffect, useRef, type ReactNode } from "react";
import { CreditCard, Smartphone, X } from "lucide-react";

export const gatewayInputClass = "mt-2 h-touch w-full rounded-lg border border-outline-variant bg-surface px-3 text-base font-normal tabular-nums focus:border-primary focus:outline-none focus:ring-1 focus:ring-primary";

export function GatewayMethodTabs({ value, onChange }: {
  value: "stk" | "c2b";
  onChange: (value: "stk" | "c2b") => void;
}) {
  return <div role="tablist" aria-label="Payment method" className="grid grid-cols-2 border-b border-outline-variant">
    {(["stk", "c2b"] as const).map(tab => <button key={tab} type="button" role="tab" aria-selected={value === tab}
      onClick={() => onChange(tab)}
      className={`flex min-h-12 items-center justify-center gap-2 rounded-t-lg border border-b-0 px-3 py-3 text-sm font-medium ${value === tab ? "border-outline-variant bg-surface-container text-primary" : "border-transparent text-on-surface-variant hover:bg-surface-container-low"}`}>
      {tab === "stk" ? <Smartphone aria-hidden="true" className="size-4" /> : <CreditCard aria-hidden="true" className="size-4" />}
      {tab === "stk" ? "STK Push" : "C2B Payment"}
    </button>)}
  </div>;
}

export function GatewayInteractionPanel({ children }: { children: ReactNode }) {
  return <div className="space-y-4 rounded-xl border border-outline-variant bg-surface-container-low p-4 sm:p-5">{children}</div>;
}

/** Shared presentation only; callers retain their gateway contracts and lifecycle. */
export function GatewayDialogFrame({
  channel,
  locked,
  onClose,
  children,
  title = "M-PESA payment",
}: {
  channel: string;
  locked: boolean;
  onClose: () => void;
  children: ReactNode;
  title?: string;
}) {
  const frame = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    frame.current?.focus();
    return () => {
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <div className="retail-theme fixed inset-0 z-[70] flex items-end justify-center bg-scrim/50 backdrop-blur-sm sm:items-center sm:p-4">
      <section
        ref={frame}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Gateway payment"
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.stopPropagation();
            if (!locked) onClose();
          }
          if (event.key === "Tab") {
            const controls = Array.from(
              frame.current?.querySelectorAll<HTMLElement>(
                "button:not(:disabled), input:not(:disabled), summary",
              ) || [],
            );
            const first = controls[0],
              last = controls.at(-1);
            if (
              event.shiftKey &&
              (document.activeElement === first ||
                document.activeElement === frame.current)
            ) {
              event.preventDefault();
              last?.focus();
            } else if (!event.shiftKey && document.activeElement === last) {
              event.preventDefault();
              first?.focus();
            }
          }
        }}
        className="flex max-h-[100dvh] w-full flex-col overflow-hidden rounded-t-2xl border border-outline-variant bg-surface text-on-surface outline-none sm:max-h-[90dvh] sm:max-w-3xl sm:rounded-xl"
      >
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-outline-variant p-4 sm:px-6 sm:py-5">
          <div className="min-w-0">
            <h3 className="text-lg font-semibold">{title}</h3>
            <p className="break-words text-sm text-on-surface-variant">
              {channel}
            </p>
          </div>
          <button
            type="button"
            aria-label="Close gateway payment"
            disabled={locked}
            onClick={onClose}
            className="flex size-11 shrink-0 items-center justify-center rounded-md hover:bg-surface-container disabled:opacity-40"
          >
            <X className="size-5" />
          </button>
        </header>
        <div className="min-h-0 overflow-y-auto p-4 pb-[max(1rem,env(safe-area-inset-bottom))] sm:p-6">
          {children}
        </div>
      </section>
    </div>
  );
}
