import { LoaderCircle } from "lucide-react";

export function PosStartupLoading() {
  return (
    <div className="flex min-h-dvh items-center justify-center bg-background px-6 text-on-surface">
      <div role="status" aria-live="polite" className="flex items-center gap-3">
        <LoaderCircle
          aria-hidden="true"
          className="size-5 animate-spin motion-reduce:animate-none"
        />
        <span className="text-sm font-medium">Loading POS…</span>
      </div>
    </div>
  );
}
