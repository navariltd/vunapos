import type { ReactNode } from "react";

/** Compact border label on phones; retain the existing stacked label on wider screens. */
export function MobileFieldLabel({ label, children, className = "" }: {
  label: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <label className={`relative max-md:block max-md:mt-2 max-md:[&>input]:mt-0 max-md:[&>select]:mt-0 max-md:[&>textarea]:mt-0 ${className}`}>
      <span className="max-md:absolute max-md:-top-2 max-md:left-2 max-md:z-10 max-md:max-w-[calc(100%-1rem)] max-md:truncate max-md:bg-surface max-md:px-1 max-md:text-xs max-md:leading-4 max-md:text-on-surface-variant">
        {label}
      </span>
      {children}
    </label>
  );
}
