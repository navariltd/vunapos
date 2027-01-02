import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { ChevronDown, Plus, X } from "lucide-react";

import { Button } from "./Button";

export type LinkOption = { value: string; label: string; description?: string };

type LinkComboboxProps = {
  label: string;
  inputLabel: string;
  placeholder: string;
  listLabel: string;
  openLabel: string;
  clearLabel: string;
  emptyLabel: string;
  loadingLabel?: string;
  options: LinkOption[];
  selected?: LinkOption;
  disabled?: boolean;
  loading?: boolean;
  error?: string;
  invalid?: boolean;
  errorId?: string;
  icon?: ReactNode;
  onSelect: (value: string) => void;
  onClear?: () => void;
  onSearchChange?: (query: string, open: boolean) => void;
  onRetry?: () => void;
  onCreate?: (query: string) => void;
  createLabel?: string;
};

export function LinkCombobox({
  label: borderLabel, inputLabel, placeholder, listLabel, openLabel, clearLabel,
  emptyLabel, loadingLabel = "Loading…", options, selected, disabled = false,
  loading: isLoading = false, error, invalid, errorId, icon, onSelect, onClear, onSearchChange,
  onRetry, onCreate, createLabel,
}: LinkComboboxProps) {
  const selectorRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [activeIndex, setActiveIndex] = useState(-1);
  const [listHeight, setListHeight] = useState(240);
  const [openAbove, setOpenAbove] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  useEffect(() => {
    onSearchChange?.(query, isOpen && !disabled);
  }, [query, isOpen, disabled, onSearchChange]);
  const filteredOptions = isLoading || error ? [] : onSearchChange ? options : options.filter(option =>
    `${option.label} ${option.value} ${option.description || ""}`.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  );

  const close = () => {
    setIsOpen(false);
    setQuery("");
    setActiveIndex(-1);
  };
  const select = (option: LinkOption) => {
    if (option.value !== selected?.value) onSelect(option.value);
    close();
    searchInputRef.current?.blur();
  };

  useEffect(() => {
    if (!isOpen) return;
    const closeWhenOutside = (event: PointerEvent) => {
      if (selectorRef.current?.contains(event.target as Node)) return;
      setIsOpen(false);
    };
    document.addEventListener("pointerdown", closeWhenOutside);
    return () => document.removeEventListener("pointerdown", closeWhenOutside);
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const resize = (moveInput = false) => {
      const viewport = window.visualViewport;
      let bottom =
        (viewport?.height ?? window.innerHeight) + (viewport?.offsetTop ?? 0);
      let top = viewport?.offsetTop ?? 0;
      let scrollParent: HTMLElement | undefined;
      // Cart drawers and workspaces can clip a dropdown before the viewport does.
      for (let parent = selectorRef.current?.parentElement; parent; parent = parent.parentElement) {
        if (/(auto|scroll|hidden|clip)/.test(getComputedStyle(parent).overflowY)) {
          const bounds = parent.getBoundingClientRect();
          top = Math.max(top, bounds.top);
          bottom = Math.min(bottom, bounds.bottom);
          if (!scrollParent && /(auto|scroll)/.test(getComputedStyle(parent).overflowY)) scrollParent = parent;
        }
      }
      let rect = selectorRef.current?.getBoundingClientRect();
      if (!rect) return;
      const phone = window.innerWidth < 768;
      // Move the field, not the results, when the phone keyboard takes space.
      // Only do this on open/resize, not on user scrolling through the list.
      if (phone && moveInput && scrollParent && bottom - rect.bottom < 200) {
        scrollParent.scrollTop += Math.max(0, rect.top - top - 16);
        rect = selectorRef.current!.getBoundingClientRect();
      }
      const below = bottom - rect.bottom - 16;
      const above = rect.top - top - 16;
      const flip = !phone && below < 144 && above > below;
      setOpenAbove(flip);
      setListHeight(Math.max(48, Math.min(240, flip ? above : below)));
    };
    const onResize = () => resize(true);
    const onScroll = () => resize();
    onResize();
    window.addEventListener("resize", onResize);
    window.addEventListener("scroll", onScroll, true);
    window.visualViewport?.addEventListener("resize", onResize);
    window.visualViewport?.addEventListener("scroll", onResize);
    return () => {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("scroll", onScroll, true);
      window.visualViewport?.removeEventListener("resize", onResize);
      window.visualViewport?.removeEventListener("scroll", onResize);
    };
  }, [isOpen]);

  useEffect(() => {
    if (activeIndex >= 0)
      document
        .getElementById(`${listId}-${activeIndex}`)
        ?.scrollIntoView?.({ block: "nearest" });
  }, [activeIndex, listId]);

  const toggleDropdown = () => {
    setIsOpen((current) => {
      const nextOpen = !current;
      if (nextOpen) {
        setQuery("");
      }
      return nextOpen;
    });
  };

  return (
    <div
      ref={selectorRef}
      className={`relative min-w-0 w-full ${borderLabel ? "mt-2" : ""}`}
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) close();
      }}
    >
      {borderLabel && (
        <label
          htmlFor={`${listId}-input`}
          className="absolute -top-2 left-3 z-10 max-w-[90%] truncate bg-surface-container-low px-1 text-xs leading-4 text-on-surface-variant"
        >
          {borderLabel}
        </label>
      )}
      <div className={`flex min-h-touch items-center rounded-md border bg-surface-container-low ${invalid ? "border-error focus-within:border-error" : "border-outline-variant focus-within:border-primary"}`}>
        {icon && <span className="ml-3 shrink-0 text-on-surface-variant">{icon}</span>}
        <input
          ref={searchInputRef}
          id={`${listId}-input`}
          role="combobox"
          aria-label={inputLabel}
          aria-invalid={invalid || undefined}
          aria-describedby={invalid ? errorId : undefined}
          disabled={disabled}
          aria-expanded={isOpen && !disabled}
          aria-controls={isOpen && !disabled ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={
            isOpen && activeIndex >= 0 && filteredOptions[activeIndex]
              ? `${listId}-${activeIndex}`
              : undefined
          }
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder={placeholder}
          className="h-touch min-w-0 flex-1 bg-transparent px-3 text-base text-on-surface outline-none sm:text-sm"
          value={isOpen ? query : (selected?.label ?? "")}
          onFocus={() => {
            setQuery("");
            setIsOpen(true);
            setActiveIndex(-1);
          }}
          onClick={() => {
            if (!isOpen) {
              setQuery("");
              setIsOpen(true);
            }
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setIsOpen(true);
            setActiveIndex(-1);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape" && isOpen) {
              event.preventDefault();
              event.stopPropagation();
              close();
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              event.stopPropagation();
              setIsOpen(true);
              setActiveIndex((current) =>
                filteredOptions.length
                  ? (current +
                      (event.key === "ArrowDown" ? 1 : -1) +
                      filteredOptions.length) %
                    filteredOptions.length
                  : -1,
              );
            }
            if (event.key === "Enter" && isOpen) {
              event.preventDefault();
              event.stopPropagation();
              if (filteredOptions[activeIndex]) select(filteredOptions[activeIndex]);
            }
          }}
        />
        {selected && onClear ? (
          <button
            type="button"
            className="flex h-touch w-touch shrink-0 items-center justify-center text-on-surface-variant hover:text-error"
            onClick={() => {
              onClear?.();
              setQuery("");
              setIsOpen(true);
              searchInputRef.current?.focus();
            }}
            aria-label={clearLabel}
            disabled={disabled}
          >
            <X className="size-4" />
          </button>
        ) : null}
        <button
          type="button"
          className="flex h-touch w-touch shrink-0 items-center justify-center text-on-surface-variant hover:text-on-surface"
          onClick={() => {
            toggleDropdown();
            if (!isOpen) searchInputRef.current?.focus();
          }}
          aria-label={openLabel}
          disabled={disabled}
        >
          <ChevronDown
            className={`size-4 transition-transform ${isOpen ? "rotate-180" : ""}`}
          />
        </button>
      </div>

      {isOpen && !disabled ? (
        <div
          className={`absolute left-0 right-0 z-30 overflow-y-auto overscroll-contain rounded-md border border-outline-variant bg-surface shadow-sm ${openAbove ? "bottom-full mb-3" : "top-full mt-1"}`}
          style={{ maxHeight: listHeight }}
        >
          {isLoading ? (
            <p
              role="status"
              className="px-3 py-2 text-sm text-on-surface-variant"
            >
              {loadingLabel}
            </p>
          ) : null}

          {error && (
            <div role="alert" className="px-3 py-2 text-sm text-error">
              {error}
              <Button variant="ghost" size="sm" onClick={onRetry}>
                Retry
              </Button>
            </div>
          )}
          <div id={listId} role="listbox" aria-label={listLabel}>
            {filteredOptions.length ? (
              filteredOptions.map((option, index) => (
                <button
                  key={option.value}
                  type="button"
                  id={`${listId}-${index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={
                    option.value === selected?.value
                  }
                  className={`block min-h-touch w-full border-b border-outline-variant px-3 py-2 text-left text-sm last:border-b-0 hover:bg-surface-container-low ${index === activeIndex ? "bg-surface-container-low" : ""}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => select(option)}
                >
                  <span className="font-medium text-on-surface">
                    {option.label}
                  </span>
                  <span className="block text-xs text-on-surface-variant">
                    {option.description}
                  </span>
                </button>
              ))
            ) : !isLoading && !error ? (
              <p className="px-3 py-2 text-sm text-on-surface-variant">
                {emptyLabel}
              </p>
            ) : null}
          </div>

          {onCreate ? (
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-2"
              onClick={() => {
                onCreate(query.trim());
                setQuery("");
                setIsOpen(false);
              }}
            >
              <Plus className="size-4" />
              {createLabel}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
