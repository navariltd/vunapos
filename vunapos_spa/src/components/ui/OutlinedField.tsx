import type { ReactNode } from "react";

/** A persistent border label; child controls retain their accessible names. */
export function OutlinedField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <fieldset className="min-w-0 rounded-lg border border-outline-variant bg-surface px-2 pb-1 focus-within:border-primary">
      <legend className="max-w-full px-1 text-xs leading-4 text-on-surface-variant">{label}</legend>
      {children}
    </fieldset>
  );
}
