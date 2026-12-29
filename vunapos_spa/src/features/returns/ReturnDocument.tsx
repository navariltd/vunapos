import { useEffect, useRef, type ReactNode } from "react";
import { ArrowLeft } from "lucide-react";
import { Button } from "../../components/ui/Button";

/** Focused stock-document presentation, with one scroll body and reachable actions. */
export function ReturnDocument({
  title,
  source,
  busy,
  onBack,
  actions,
  children,
}: {
  title: string;
  source: string;
  busy: boolean;
  onBack: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    root.current?.focus();
    return () => previous?.focus?.();
  }, []);
  return (
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      data-focused-workflow
      className="retail-theme fixed inset-0 z-[80] flex flex-col bg-surface text-on-surface outline-none"
      onKeyDown={(event) => {
        if (
          event.key === "Escape" &&
          !event.defaultPrevented &&
          !busy &&
          !root.current?.querySelector('[role="menu"], [role="listbox"]')
        ) {
          event.preventDefault();
          onBack();
        }
      }}
    >
      <header className="flex shrink-0 items-center gap-3 border-b border-outline-variant px-4 py-3 pt-[max(.75rem,env(safe-area-inset-top))]">
        <Button
          variant="ghost"
          aria-label="Back to document"
          disabled={busy}
          onClick={onBack}
        >
          <ArrowLeft size={20} />
        </Button>
        <div className="min-w-0 flex-1">
          <h1 className="break-words text-lg font-semibold">{title}</h1>
          <p className="break-words text-sm text-on-surface-variant">
            {source}
          </p>
        </div>
        <div className="hidden gap-2 lg:flex">{actions}</div>
      </header>
      <div
        data-pos-scroll
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain"
      >
        <div className="mx-auto w-full max-w-5xl space-y-4 p-4 sm:p-6">
          {busy && <p role="status">Loading…</p>}
          {children}
        </div>
      </div>
      {actions && (
        <footer className="flex shrink-0 flex-wrap justify-end gap-2 border-t border-outline-variant p-3 pb-[max(.75rem,env(safe-area-inset-bottom))] lg:hidden">
          {actions}
        </footer>
      )}
    </div>
  );
}
