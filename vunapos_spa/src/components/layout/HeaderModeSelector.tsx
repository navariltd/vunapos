import { ChevronDown } from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function HeaderModeSelector({ label, value, options, disabled, onChange }: {
  label: string; value: string; options: { value: string; label: string }[];
  disabled?: boolean; onChange: (value: string) => void;
}) {
  return <label className="flex items-center gap-2 text-xs text-on-surface-variant">
    <span className="hidden sm:inline">{label}</span>
    <span className="relative">
      <select aria-label={label} value={value} disabled={disabled || options.length < 2}
        onChange={event => onChange(event.target.value)}
        className="h-11 max-w-36 appearance-none rounded-md border border-outline-variant bg-surface-container-low py-0 pl-2 pr-7 text-sm font-medium text-on-surface outline-none hover:border-outline focus:border-primary sm:max-w-none sm:pl-3 sm:pr-8">
        {options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
      </select>
      <ChevronDown className="pointer-events-none absolute right-2 top-1/2 size-4 -translate-y-1/2" />
    </span>
  </label>;
}

/** Render workspace-owned controls in the application header, retaining their state owner. */
export function WorkspaceHeaderMode({ children }: { children: ReactNode }) {
  const [target, setTarget] = useState<HTMLElement | null>(null);
  useEffect(() => { setTarget(document.getElementById("workspace-header-mode")); }, []);
  return target ? createPortal(children, target) : null;
}
