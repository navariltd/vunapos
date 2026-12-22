import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";

type Option = { value: string; label?: string; description?: string };
export function SearchSelect({
  id,
  options,
  value,
  disabled,
  onSelect,
  placeholder,
  searchLabel,
  listLabel,
  emptyLabel,
  onQuery,
  loading,
  error,
  retry,
  clearable,
  popover = false,
  popoverWidth,
  validationError,
}: {
  id: string;
  options: Option[];
  value: string;
  disabled?: boolean;
  onSelect: (value: string) => void;
  placeholder: string;
  searchLabel: string;
  listLabel: string;
  emptyLabel: string;
  onQuery?: (query: string | null) => void;
  loading?: boolean;
  error?: boolean;
  retry?: () => void;
  clearable?: boolean;
  popover?: boolean;
  popoverWidth?: number;
  validationError?: string;
}) {
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  function toggle(next: boolean) {
    setOpen(next);
    onQuery?.(next ? "" : null);
  }
  const selected = options.find((person) => person.value === value);
  const filtered =
    loading || error
      ? []
      : onQuery
      ? options
      : options.filter((person) =>
          `${person.label || ""} ${person.value}`
            .toLocaleLowerCase()
            .includes(query.trim().toLocaleLowerCase())
        );
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) toggle(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open, onQuery]);
  useEffect(() => {
    if (open)
      document
        .getElementById(`${listId}-${active}`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, listId]);

  function choose(person: Option) {
    toggle(false);
    onSelect(person.value);
  }
  return (
    <div
      ref={container}
      className="relative mt-2"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          toggle(false);
      }}
    >
      <button
        ref={trigger}
        id={id}
        type="button"
        disabled={disabled}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-invalid={validationError ? true : undefined}
        aria-describedby={validationError ? `${listId}-error` : undefined}
        className={`flex h-11 w-full items-center justify-between gap-2 rounded-md border bg-surface-container-low px-3 text-left text-on-surface ${validationError ? "border-error focus-visible:outline-error" : "border-outline-variant focus-visible:outline-primary"}`}
        onClick={() => {
          setQuery("");
          setActive(0);
          toggle(!open);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setQuery("");
            setActive(0);
            toggle(true);
          }
        }}
      >
        <span className="truncate">
          {selected?.label || value || placeholder}
        </span>
        <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
      </button>
      {validationError && <p id={`${listId}-error`} role="alert" className="mt-1 text-xs text-error">{validationError}</p>}
      {open && !disabled ? (
        <div style={popover && popoverWidth ? { width: `min(${popoverWidth}px, calc(100vw - 32px))` } : undefined}
          className={`mt-2 rounded-md border border-outline-variant bg-surface p-3 ${popover ? `${popoverWidth ? "right-0" : "inset-x-0"} absolute top-full z-20 shadow-md` : ""}`}>
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-on-surface-variant"
            />
            <input
              autoFocus
              role="combobox"
              aria-label={searchLabel}
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={
                filtered[active] ? `${listId}-${active}` : undefined
              }
              placeholder={searchLabel}
              autoComplete="off"
              value={query}
              className="h-11 w-full rounded-md border border-outline-variant bg-surface pl-9 pr-3 text-sm text-on-surface outline-none focus:border-primary"
              onChange={(event) => {
                setQuery(event.target.value);
                onQuery?.(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  toggle(false);
                  trigger.current?.focus();
                }
                if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                  event.preventDefault();
                  setActive((index) =>
                    Math.max(
                      0,
                      Math.min(
                        filtered.length - 1,
                        index + (event.key === "ArrowDown" ? 1 : -1)
                      )
                    )
                  );
                }
                if (event.key === "Enter") {
                  event.preventDefault();
                  if (filtered[active]) choose(filtered[active]);
                }
              }}
            />
          </div>
          <div
            id={listId}
            role="listbox"
            aria-label={listLabel}
            className="mt-3 max-h-48 overflow-auto rounded-md border border-outline-variant"
          >
            {filtered.map((person, index) => (
              <button
                key={person.value}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={person.value === value}
                className={`block min-h-11 w-full px-3 py-2 text-left text-sm text-on-surface ${
                  active === index
                    ? "bg-surface-container-low"
                    : "hover:bg-surface-container-low"
                }`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(person)}
              >
                <span className="block font-medium">
                  {person.label || person.value}
                </span>
                {person.description || (person.label && person.label !== person.value) ? (
                  <span className="block text-xs text-on-surface-variant">
                    {person.description || person.value}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          {error && retry && (
            <button
              type="button"
              onClick={retry}
              className="p-2 text-sm underline"
            >
              Retry search
            </button>
          )}
          {clearable && value && (
            <button
              type="button"
              onClick={() => choose({ value: "" })}
              className="p-2 text-sm underline"
            >
              Clear selection
            </button>
          )}
          {!filtered.length ? (
            <p role="status" className="py-2 text-sm text-on-surface-variant">
              {error
                ? "Could not load results."
                : loading
                ? "Searching…"
                : emptyLabel}
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
