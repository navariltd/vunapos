import { X } from "lucide-react";

export function CartHeader({ lines, onClose }: { lines: number; onClose?: () => void }) {
  return (
    <header className="flex min-h-[52px] shrink-0 items-center justify-between gap-3 border-b border-outline-variant px-4">
      <div className="flex min-w-0 items-baseline gap-2">
        <h2 className="text-base font-semibold text-on-surface">Cart</h2>
        <span className="text-xs tabular-nums text-on-surface-variant">{lines} {lines === 1 ? "line" : "lines"}</span>
      </div>
      {onClose && <button type="button" aria-label="Close cart" onClick={onClose}
        className="flex size-11 items-center justify-center rounded-lg text-on-surface-variant hover:bg-surface-container-low focus-visible:outline-primary">
        <X className="size-5" />
      </button>}
    </header>
  );
}
