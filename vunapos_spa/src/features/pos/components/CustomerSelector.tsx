import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown, Plus, UserRound, X } from "lucide-react";

import { Button } from "../../../components/ui/Button";
import type { CustomerDTO } from "../types";
import { useCustomerSearch } from "../hooks/useCustomerSearch";
import { CustomerCreateSheet } from "./CustomerCreateSheet";

type CustomerSelectorProps = {
  borderLabel?: string;
  showIcon?: boolean;
  allowCreate?: boolean;
  onClear?: () => void;
  onSelect: (customer: CustomerDTO) => void;
  posProfile?: string;
  selectedCustomer?: CustomerDTO | null;
};

export function CustomerSelector({
  borderLabel = "Customer",
  showIcon = false,
  allowCreate = true,
  onClear,
  onSelect,
  posProfile,
  selectedCustomer,
}: CustomerSelectorProps) {
  const selectorRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const listId = useId();
  const [activeIndex, setActiveIndex] = useState(-1);
  const [listHeight, setListHeight] = useState(240);
  const [openAbove, setOpenAbove] = useState(false);
  const [isOpen, setIsOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [createSheetName, setCreateSheetName] = useState<string | null>(null);
  const { customers, isLoading, error, search } = useCustomerSearch(
    query,
    posProfile,
    isOpen,
  );

  const close = () => {
    setIsOpen(false);
    setQuery("");
    setActiveIndex(-1);
  };
  const select = (customer: CustomerDTO) => {
    if (customer.customer !== selectedCustomer?.customer) onSelect(customer);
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
      <div className="flex min-h-touch items-center rounded-md border border-outline-variant bg-surface-container-low focus-within:border-primary">
        {showIcon && (
          <UserRound
            aria-hidden="true"
            className="ml-3 size-4 shrink-0 text-on-surface-variant"
          />
        )}
        <input
          ref={searchInputRef}
          id={`${listId}-input`}
          role="combobox"
          aria-label="Select customer"
          aria-expanded={isOpen}
          aria-controls={isOpen ? listId : undefined}
          aria-autocomplete="list"
          aria-activedescendant={
            isOpen && activeIndex >= 0 && customers[activeIndex]
              ? `${listId}-${activeIndex}`
              : undefined
          }
          autoComplete="off"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
          placeholder="Search name, phone, email or ID"
          className="h-touch min-w-0 flex-1 bg-transparent px-3 text-base text-on-surface outline-none sm:text-sm"
          value={isOpen ? query : (selectedCustomer?.customer_name ?? "")}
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
                customers.length
                  ? (current +
                      (event.key === "ArrowDown" ? 1 : -1) +
                      customers.length) %
                    customers.length
                  : -1,
              );
            }
            if (event.key === "Enter" && isOpen) {
              event.preventDefault();
              event.stopPropagation();
              if (customers[activeIndex]) select(customers[activeIndex]);
            }
          }}
        />
        {selectedCustomer && onClear ? (
          <button
            type="button"
            className="flex h-touch w-touch shrink-0 items-center justify-center text-on-surface-variant hover:text-error"
            onClick={() => {
              onClear?.();
              setQuery("");
              setIsOpen(true);
              searchInputRef.current?.focus();
            }}
            aria-label="Clear selected customer"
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
          aria-label="Open customer list"
        >
          <ChevronDown
            className={`size-4 transition-transform ${isOpen ? "rotate-180" : ""}`}
          />
        </button>
      </div>

      {isOpen ? (
        <div
          className={`absolute left-0 right-0 z-30 overflow-y-auto overscroll-contain rounded-md border border-outline-variant bg-surface shadow-sm ${openAbove ? "bottom-full mb-3" : "top-full mt-1"}`}
          style={{ maxHeight: listHeight }}
        >
          {isLoading ? (
            <p
              role="status"
              className="px-3 py-2 text-sm text-on-surface-variant"
            >
              Searching customers...
            </p>
          ) : null}

          {error && (
            <div role="alert" className="px-3 py-2 text-sm text-error">
              {error}
              <Button variant="ghost" size="sm" onClick={search}>
                Retry
              </Button>
            </div>
          )}
          <div id={listId} role="listbox" aria-label="Customers">
            {customers.length ? (
              customers.map((customer, index) => (
                <button
                  key={customer.customer}
                  type="button"
                  id={`${listId}-${index}`}
                  role="option"
                  tabIndex={-1}
                  aria-selected={
                    customer.customer === selectedCustomer?.customer
                  }
                  className={`block min-h-touch w-full border-b border-outline-variant px-3 py-2 text-left text-sm last:border-b-0 hover:bg-surface-container-low ${index === activeIndex ? "bg-surface-container-low" : ""}`}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => select(customer)}
                >
                  <span className="font-medium text-on-surface">
                    {customer.customer_name}
                  </span>
                  <span className="block text-xs text-on-surface-variant">
                    {customer.mobile_no ||
                      customer.email_id ||
                      customer.customer}
                  </span>
                </button>
              ))
            ) : !isLoading && !error ? (
              <p className="px-3 py-2 text-sm text-on-surface-variant">
                No customers found.
              </p>
            ) : null}
          </div>

          {allowCreate ? (
            <Button
              variant="ghost"
              size="sm"
              className="w-full justify-start gap-2"
              onClick={() => {
                setCreateSheetName(query.trim());
                setQuery("");
                setIsOpen(false);
              }}
            >
              <Plus className="size-4" />
              Create customer
            </Button>
          ) : null}
        </div>
      ) : null}
      {createSheetName !== null ? (
        <CustomerCreateSheet
          posProfile={posProfile}
          initialName={createSheetName}
          onClose={() => setCreateSheetName(null)}
          onSelect={onSelect}
        />
      ) : null}
    </div>
  );
}
