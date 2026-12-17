import { useCallback, useEffect, useRef, useState } from "react";
import { useFrappeGetCall } from "frappe-react-sdk";
import { Plus, Search, Users, SlidersHorizontal, ChevronRight } from "lucide-react";

import { HistoryDialog } from "../pos/components/SubmittedInvoiceHistory";
import { MobileFieldLabel } from "../../components/ui/MobileFieldLabel";
import { Button } from "../../components/ui/Button";
import {
  navigateToCustomer,
  navigateToPosPage,
} from "../../lib/stores/navigationStore";
import { unwrapVunaResponse, vunaMethods } from "../../services/vunaApi";
import { CustomerCreateSheet } from "../pos/components/CustomerCreateSheet";
import type { CustomerDirectoryDTO } from "../pos/types";
import { openCustomerFromSheet } from "./customerCreation";

type Props = { posProfile?: string; defaultCurrency?: string; allowCustomerCreation?: boolean };
const PAGE_SIZE = 25;
const CUSTOMER_FILTERS_STORAGE_KEY = "vunapos.customers-filters";
type CustomerFilters = { query: string; group: string; type: string; territory: string };
const EMPTY_CUSTOMER_FILTERS: CustomerFilters = { query: "", group: "", type: "", territory: "" };
function readCustomerFilters(): CustomerFilters {
  if (typeof window === "undefined") return EMPTY_CUSTOMER_FILTERS;
  try {
    const saved = JSON.parse(window.localStorage.getItem(CUSTOMER_FILTERS_STORAGE_KEY) || "null");
    return saved && typeof saved === "object" ? { ...EMPTY_CUSTOMER_FILTERS, ...saved } : EMPTY_CUSTOMER_FILTERS;
  } catch { return EMPTY_CUSTOMER_FILTERS; }
}

function money(value: number, currency?: string | null) {
  return new Intl.NumberFormat(undefined, {
    style: currency ? "currency" : "decimal",
    currency: currency || undefined,
  }).format(value);
}

export function CustomersPage({ posProfile, defaultCurrency, allowCustomerCreation = false }: Props) {
  const [filters, setFilters] = useState<CustomerFilters>(readCustomerFilters);
  const { query, group, type, territory } = filters;
  const [start, setStart] = useState(0);
  const [filterOpen, setFilterOpen] = useState(false);
  const [draft, setDraft] = useState(filters);
  const filterAnchor = useRef<HTMLButtonElement>(null);
  const closeFilters = useCallback(() => setFilterOpen(false), []);
  const filterCount = [group, type, territory].filter(Boolean).length;
  const [isCreating, setIsCreating] = useState(false);
  useEffect(() => {
    window.localStorage.setItem(CUSTOMER_FILTERS_STORAGE_KEY, JSON.stringify(filters));
  }, [filters]);
  const params = {
    pos_profile: posProfile,
    query,
    customer_group: group,
    customer_type: type,
    territory,
    start,
    limit: PAGE_SIZE,
  };
  const response = useFrappeGetCall<unknown>(
    vunaMethods.getCustomerDirectory,
    params,
    posProfile ? ["vunapos_customer_directory", params] : null,
  );
  let directory: CustomerDirectoryDTO | null = null;
  let parseError: string | null = null;
  if (response.data) {
    try {
      directory = unwrapVunaResponse<CustomerDirectoryDTO>(response.data);
    } catch (error) {
      parseError =
        error instanceof Error ? error.message : "Unable to load customers";
    }
  }
  const error = parseError || response.error?.message;

  return (
    <section className="retail-theme min-h-0 flex-1 overflow-y-auto border-t border-outline-variant bg-surface p-4 pb-[84px] lg:pb-4">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold text-on-surface">Customers</h2>
          </div>
          <div className="flex flex-wrap gap-2">
            {allowCustomerCreation ? (
              <Button className="gap-2" onClick={() => setIsCreating(true)}>
                <Plus className="size-4" />
                New customer
              </Button>
            ) : null}
            <span className="hidden md:block"><Button variant="ghost" onClick={() => navigateToPosPage("Home")}>Back to POS</Button></span>
          </div>
        </div>
        <div className="flex gap-2">
          <label className="flex min-h-11 min-w-0 flex-1 items-center gap-2 rounded-lg border border-outline-variant bg-surface px-3">
            <Search className="size-4 shrink-0 text-on-surface-variant" />
            <input aria-label="Search customers" className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none" placeholder="Search name, mobile or email" value={query}
              onChange={event => { setFilters(current => ({ ...current, query: event.target.value })); setStart(0); }} />
          </label>
          <button ref={filterAnchor} aria-label="Customer filters" aria-expanded={filterOpen}
            className="flex min-h-11 items-center gap-2 rounded-lg border border-outline-variant px-3 text-sm"
            onClick={() => { setDraft(filters); setFilterOpen(true); }}>
            <SlidersHorizontal className="size-4" /><span className="hidden sm:inline">Filters</span>
            {!!filterCount && <span className="text-primary">{filterCount}</span>}
          </button>
        </div>
        {filterOpen && <HistoryDialog title="Filters" anchor={filterAnchor} onClose={closeFilters}
          onClear={() => setDraft(current => ({ ...current, group: "", type: "", territory: "" }))}>
          <div className="space-y-4">
            {([
              ["group", "Customer group", directory?.customer_groups || []],
              ["type", "Customer type", ["Individual", "Company"]],
              ["territory", "Territory", directory?.territories || []],
            ] as const).map(([key, label, options]) => <MobileFieldLabel key={key} label={label}>
              <select aria-label={label} className="min-h-11 w-full rounded-lg border border-outline-variant bg-surface px-3 text-sm"
                value={draft[key]} onChange={event => setDraft(current => ({ ...current, [key]: event.target.value }))}>
                <option value="">All</option>{options.map(value => <option key={value}>{value}</option>)}
              </select>
            </MobileFieldLabel>)}
            <Button className="w-full" onClick={() => { setFilters(current => ({ ...current, group: draft.group, type: draft.type, territory: draft.territory })); setStart(0); closeFilters(); }}>Apply</Button>
          </div>
        </HistoryDialog>}
        {error ? (
          <div className="rounded-md border border-error bg-error-container p-3 text-sm text-on-error-container">
            {error}
          </div>
        ) : null}
        <div>
          <div className="hidden grid-cols-[minmax(12rem,2fr)_1fr_minmax(9rem,1fr)_1fr] gap-4 border-b border-outline-variant py-3 text-xs text-on-surface-variant md:grid">
            <span>Customer</span><span>Customer group</span><span className="text-right">Outstanding balance</span><span className="text-right">Last purchase</span>
          </div>
          {response.isLoading ? <p className="p-6 text-center text-sm text-on-surface-variant">Loading customers...</p>
          : directory?.customers.length ? directory.customers.map(customer => <button
            key={customer.customer} onClick={() => navigateToCustomer(customer.customer)}
            className="grid w-full grid-cols-[minmax(0,1fr)_minmax(0,auto)_auto] items-center gap-3 border-b border-outline-variant py-4 text-left text-sm hover:bg-surface-container-low focus-visible:outline-2 focus-visible:outline-primary md:grid-cols-[minmax(12rem,2fr)_1fr_minmax(9rem,1fr)_1fr] md:gap-4 md:py-3">
            <span className="min-w-0">
              <span className="block break-words font-medium">{customer.customer_name}</span>
              <span className="block break-all text-xs text-on-surface-variant">{customer.mobile_no || customer.email_id || customer.customer}</span>
            </span>
            <span className="hidden break-words md:block">{customer.customer_group || "Uncategorized"}</span>
            <span className="max-w-[45vw] break-words text-right font-medium tabular-nums md:max-w-none">
              {customer.outstanding_balance == null ? "Unavailable" : money(customer.outstanding_balance, customer.currency || defaultCurrency)}
            </span>
            <span className="hidden text-right text-xs text-on-surface-variant md:block">{customer.last_purchase_date ? formatDate(customer.last_purchase_date) : "No purchases"}</span>
            <ChevronRight aria-hidden="true" className="size-4 text-on-surface-variant md:hidden" />
          </button>) : <div className="p-8 text-center"><Users className="mx-auto size-6 text-on-surface-variant" /><p className="mt-2 text-sm text-on-surface-variant">No customers match these filters.</p></div>}
        </div>
        {directory ? (
          <div className="flex items-center justify-between gap-3 text-sm text-on-surface-variant">
            <span>
              {directory.total_count} customer
              {directory.total_count === 1 ? "" : "s"} · Updated{" "}
              {formatDateTime(directory.as_of)}
            </span>
            <div className="flex gap-2">
              <Button
                variant="ghost"
                disabled={start === 0}
                onClick={() => setStart(Math.max(0, start - PAGE_SIZE))}
              >
                Previous
              </Button>
              <Button
                variant="ghost"
                disabled={start + PAGE_SIZE >= directory.total_count}
                onClick={() => setStart(start + PAGE_SIZE)}
              >
                Next
              </Button>
            </div>
          </div>
        ) : null}
      </div>
      {isCreating ? (
        <CustomerCreateSheet
          posProfile={posProfile}
          description="The customer opens once saved."
          onClose={() => setIsCreating(false)}
          onSelect={(customer) => openCustomerFromSheet(customer, () => response.mutate(), navigateToCustomer)}
        />
      ) : null}
    </section>
  );
}

function formatDate(value?: string) {
  if (!value) return "-";
  const date = value.split(" ")[0];
  const [year, month, day] = date.split("-");
  return year && month && day ? `${day}/${month}/${year}` : date;
}

function formatTime(value?: string) {
  if (!value) return "";
  const time = value.split(" ")[1] || value;
  const parts = time.split(".")[0].split(":");
  return parts.length >= 2
    ? `${parts[0]}:${parts[1]}:${parts[2] || "00"}`
    : time.split(".")[0];
}

function formatDateTime(value?: string) {
  const time = formatTime(value);
  return time ? `${formatDate(value)} ${time}` : formatDate(value);
}
