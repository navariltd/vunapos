import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Search } from "lucide-react";

type Salesperson = { sales_person: string; display_name?: string };

export function SalespersonSelector({
  id,
  people,
  value,
  disabled,
  onSelect,
}: {
  id: string;
  people: Salesperson[];
  value: string;
  disabled: boolean;
  onSelect: (value: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const selected = people.find((person) => person.sales_person === value);
  const filtered = people.filter((person) =>
    `${person.display_name || ""} ${person.sales_person}`
      .toLocaleLowerCase()
      .includes(query.trim().toLocaleLowerCase())
  );
  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => {
      if (!container.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);
  useEffect(() => {
    if (open)
      document
        .getElementById(`${listId}-${active}`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [open, active, listId]);

  function choose(person: Salesperson) {
    setOpen(false);
    onSelect(person.sales_person);
  }
  return (
    <div
      ref={container}
      className="relative mt-2"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null))
          setOpen(false);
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
        className="flex h-11 w-full items-center justify-between gap-2 rounded-md border border-outline-variant bg-surface-container-low px-3 text-left text-on-surface focus-visible:outline-primary"
        onClick={() => {
          setQuery("");
          setActive(0);
          setOpen(!open);
        }}
        onKeyDown={(event) => {
          if (event.key === "ArrowDown") {
            event.preventDefault();
            setQuery("");
            setActive(0);
            setOpen(true);
          }
        }}
      >
        <span className="truncate">
          {selected?.display_name || value || "Select salesperson"}
        </span>
        <ChevronDown className="size-4 shrink-0" aria-hidden="true" />
      </button>
      {open && !disabled ? (
        <div className="mt-2 rounded-md border border-outline-variant bg-surface p-3">
          <div className="relative">
            <Search
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-on-surface-variant"
            />
            <input
              autoFocus
              role="combobox"
              aria-label="Search salespeople"
              aria-autocomplete="list"
              aria-expanded="true"
              aria-controls={listId}
              aria-activedescendant={
                filtered[active] ? `${listId}-${active}` : undefined
              }
              placeholder="Search salespeople"
              autoComplete="off"
              value={query}
              className="h-11 w-full rounded-md border border-outline-variant bg-surface pl-9 pr-3 text-sm text-on-surface outline-none focus:border-primary"
              onChange={(event) => {
                setQuery(event.target.value);
                setActive(0);
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setOpen(false);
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
            aria-label="Salespeople"
            className="mt-3 max-h-48 overflow-auto rounded-md border border-outline-variant"
          >
            {filtered.map((person, index) => (
              <button
                key={person.sales_person}
                id={`${listId}-${index}`}
                type="button"
                role="option"
                tabIndex={-1}
                aria-selected={person.sales_person === value}
                className={`block min-h-11 w-full px-3 py-2 text-left text-sm text-on-surface ${
                  active === index
                    ? "bg-surface-container-low"
                    : "hover:bg-surface-container-low"
                }`}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => choose(person)}
              >
                <span className="block font-medium">
                  {person.display_name || person.sales_person}
                </span>
                {person.display_name &&
                person.display_name !== person.sales_person ? (
                  <span className="block text-xs text-on-surface-variant">
                    {person.sales_person}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
          {!filtered.length ? (
            <p role="status" className="py-2 text-sm text-on-surface-variant">
              No salespeople found.
            </p>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
