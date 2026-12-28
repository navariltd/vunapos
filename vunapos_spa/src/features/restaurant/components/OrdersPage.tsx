import { useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDownUp,
  ChevronRight,
  Search,
  SlidersHorizontal,
} from "lucide-react";

import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
import { HistoryDialog } from "../../pos/components/SubmittedInvoiceHistory";
import { DEFAULT_ORDERS_FILTER, type OrdersFilter } from "../ordersFilter";
import { soldByLabel } from "../soldBy";
import {
  navigateToOrder,
  navigateToRestaurantSession,
} from "../../../lib/stores/navigationStore";
import { useBootstrapData } from "../../pos/hooks/useBootstrapData";
import { useFloorPlan } from "../hooks/useFloorPlan";
import { useNow } from "../hooks/useNow";
import { useOpenOrders } from "../hooks/useOrderData";
import {
  filterOrders,
  isAwaitingPayment,
  isFiltered,
  isPaidKioskOrder,
  isPendingQrOrder,
  orderSourceLabel,
} from "../ordersFilter";
import { useOrdersFilterStore } from "../stores/ordersFilterStore";
import {
  elapsedLabel,
  parseServerDatetime,
  sortedServiceTypes,
} from "../tableStatus";
import { ClearTableButton } from "./ClearTableButton";
import { NewOrderButton } from "./NewOrderButton";
import { kitchenStatusClass } from "../kitchenStatus";

// Open orders, polled while the page is on screen. Search, sort and filters run on
// this device and are kept while an order is open.
export function OrdersPage({ posProfile }: { posProfile?: string }) {
  const bootstrap = useBootstrapData();
  const anchor = useRef<HTMLButtonElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<OrdersFilter | null>(null);
  const filter = useOrdersFilterStore((s) => s.filter);
  const setFilter = useOrdersFilterStore((s) => s.setFilter);
  const clearFilters = useOrdersFilterStore((s) => s.clearFilters);
  const { data: orders, error, isLoading, refresh } = useOpenOrders(posProfile);
  const { plan } = useFloorPlan(posProfile);
  const now = useNow();
  const serviceTypes = sortedServiceTypes(
    bootstrap.data?.restaurant?.service_types ?? [],
  );
  const currentUser = bootstrap.data?.current_user;

  const floors = (plan?.floors ?? []).filter((floor) => floor.is_active);
  const floorOfTable = useMemo(
    () =>
      new Map(
        (plan?.floors ?? []).flatMap((floor) =>
          floor.tables.map((table) => [table.name, floor.name] as const),
        ),
      ),
    [plan],
  );
  const visible = useMemo(
    () =>
      orders
        ? filterOrders(orders, filter, { currentUser, floorOfTable })
        : null,
    [currentUser, filter, floorOfTable, orders],
  );
  const filtered = isFiltered(filter);
  const loaded = Boolean(visible);
  useLayoutEffect(() => {
    if (list.current)
      list.current.scrollTop = useOrdersFilterStore.getState().scrollTop;
  }, [filter, loaded]);
  const filterCount = [
    filter.mine,
    filter.awaitingPayment,
    filter.floor,
    filter.serviceType,
  ].filter(Boolean).length;

  let body;
  if (!visible && isLoading) {
    body = (
      <EmptyState title="Loading orders" description="Fetching open orders." />
    );
  } else if (!visible) {
    body = (
      <EmptyState
        title="Orders unavailable"
        description={error || "Open orders could not be loaded."}
        action={<Button onClick={() => void refresh()}>Try again</Button>}
      />
    );
  } else if (!visible.length) {
    body = filtered ? (
      <EmptyState
        title="No matching orders"
        description="No open order matches the search and filters."
        action={
          <Button variant="ghost" onClick={clearFilters}>
            Clear filters
          </Button>
        }
      />
    ) : (
      <EmptyState
        title="No open orders"
        description="Start one with New order or from the floor."
      />
    );
  } else {
    body = (
      <div>
        <div className="hidden grid-cols-[2fr_1.5fr_1fr_1fr_1.5fr_20px] gap-4 border-b border-outline-variant px-3 py-2 text-xs text-on-surface-variant lg:grid">
          <span>Order / Table</span>
          <span>Customer</span>
          <span>Salesperson</span>
          <span>Opened / Elapsed</span>
          <span>Status</span>
          <span />
        </div>
        <ul className="min-w-0 divide-y divide-outline-variant">
          {visible.map((order) => (
            <li key={order.name} className="min-w-0">
              <button
                type="button"
                className="grid w-full min-w-0 grid-cols-[1fr_auto] items-center gap-x-3 gap-y-1 px-3 py-3 text-left hover:bg-surface-container-low focus-visible:outline-2 focus-visible:outline-primary lg:grid-cols-[2fr_1.5fr_1fr_1fr_1.5fr_20px] lg:gap-4"
                onClick={() =>
                  order.restaurant_session
                    ? navigateToRestaurantSession(order.restaurant_session)
                    : navigateToOrder(order.name)
                }
              >
                <span className="min-w-0 break-words">
                  <span className="block text-sm font-semibold text-on-surface">
                    {order.table_label
                      ? `Table ${order.table_label} · ${order.service_type}`
                      : order.order_number
                        ? `Order ${order.order_number} · ${order.service_type}`
                        : order.service_type}
                  </span>
                  <span className="block break-all text-xs text-on-surface-variant">
                    {order.name}
                  </span>
                  {orderSourceLabel(order) ? (
                    <span className="text-xs text-on-surface-variant">
                      {orderSourceLabel(order)}
                    </span>
                  ) : null}
                </span>
                <span className="col-start-1 row-start-2 min-w-0 break-words text-sm lg:col-auto lg:row-auto">
                  {order.customer || "—"}
                </span>
                <span className="col-start-1 row-start-3 min-w-0 break-words text-xs text-on-surface-variant lg:col-auto lg:row-auto">
                  {isPendingQrOrder(order)
                    ? "—"
                    : soldByLabel(order) || "—"}
                </span>
                <span className="col-start-2 row-start-1 text-right text-xs tabular-nums text-on-surface-variant lg:col-auto lg:row-auto lg:text-left">
                  <span className="block">
                    {elapsedLabel(order.opened_at, now)}
                  </span>
                  <span className="block">
                    {order.opened_at
                      ? parseServerDatetime(order.opened_at).toLocaleString(
                          "en-GB",
                          {
                            day: "2-digit",
                            month: "2-digit",
                            year: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                          },
                        )
                      : "—"}
                  </span>
                </span>
                <span className="col-span-2 flex flex-wrap gap-1 pt-1 lg:col-span-1 lg:pt-0">
                  {isPendingQrOrder(order) ? (
                    <span className="rounded-full bg-status-qr-container px-2 py-1 text-xs font-semibold text-on-surface">
                      New QR order
                    </span>
                  ) : null}
                  {isAwaitingPayment(order) ? (
                    <span className="rounded-full bg-tertiary-container px-2 py-1 text-xs font-semibold text-on-tertiary-container">
                      Awaiting payment
                    </span>
                  ) : null}
                  {isPaidKioskOrder(order) ? (
                    <span className="rounded-full bg-status-paid-container px-2 py-1 text-xs font-semibold text-on-surface">
                      Paid
                    </span>
                  ) : null}
                  {order.billing_pending ? (
                    <span className="rounded-full bg-tertiary-container px-2 py-1 text-xs font-semibold text-on-tertiary-container">
                      Billing pending
                    </span>
                  ) : null}
                  {order.preparation_status &&
                  order.preparation_status !== "No preparation" ? (
                    <span
                      title="Preparation across stations you can access"
                      className={`rounded-full px-2 py-1 text-xs font-semibold ${kitchenStatusClass(
                        order.preparation_status,
                      )}`}
                    >
                      Kitchen: {order.preparation_status}
                    </span>
                  ) : null}
                </span>
                <ChevronRight
                  className="col-start-2 row-start-2 size-4 justify-self-end text-on-surface-variant lg:col-auto lg:row-auto"
                  aria-hidden="true"
                />
              </button>
              {isPaidKioskOrder(order) &&
              order.restaurant_session &&
              order.table_label ? (
                <div className="flex justify-end px-3 pb-2">
                  <ClearTableButton
                    session={order.restaurant_session}
                    tableLabels={order.table_label}
                    onCleared={() => void refresh()}
                  />
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      </div>
    );
  }

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-hidden p-3 lg:p-4">
      <div className="flex min-w-0 items-center gap-3">
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold text-on-surface">
          Open Orders
          {visible && orders ? (
            <span className="font-normal text-on-surface-variant">
              {" "}
              ·{" "}
              {filtered
                ? `${visible.length} of ${orders.length}`
                : orders.length}
            </span>
          ) : null}
        </h2>
        {bootstrap.data?.restaurant ? <NewOrderButton /> : null}
      </div>

      <div className="flex min-w-0 items-center gap-2">
        <label className="relative min-w-0 flex-1">
          <span className="sr-only">Search orders</span>
          <Search
            className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-on-surface-variant"
            aria-hidden="true"
          />
          <input
            type="search"
            value={filter.query}
            placeholder="Table, customer or order"
            className="h-11 w-full rounded-md border border-outline-variant bg-surface pl-9 pr-3 text-sm text-on-surface outline-none focus:border-primary"
            onChange={(event) => setFilter({ query: event.target.value })}
          />
        </label>
        <Button
          variant="outline"
          className="h-11 shrink-0 gap-2 px-3"
          aria-label={
            filter.sort === "oldest"
              ? "Oldest first. Show newest first"
              : "Newest first. Show oldest first"
          }
          onClick={() =>
            setFilter({ sort: filter.sort === "oldest" ? "newest" : "oldest" })
          }
        >
          <ArrowDownUp className="size-4" aria-hidden="true" />
          <span className="hidden text-sm sm:inline">
            {filter.sort === "oldest" ? "Oldest" : "Newest"}
          </span>
        </Button>
        <button
          ref={anchor}
          type="button"
          className="flex h-11 shrink-0 items-center justify-center gap-2 rounded-md border border-outline-variant bg-surface px-3 text-sm hover:bg-surface-container focus-visible:outline-2 focus-visible:outline-primary"
          aria-label={`Filters${filterCount ? ` (${filterCount})` : ""}`}
          onClick={() => setDraft({ ...filter })}
        >
          <SlidersHorizontal className="size-4" aria-hidden="true" />
          <span className="hidden sm:inline">Filters</span>
          {filterCount || null}
        </button>
      </div>

      {error && orders ? (
        <p className="text-xs text-error" role="status">
          Orders could not be refreshed. Retrying.
        </p>
      ) : null}
      <div
        ref={list}
        onScroll={(event) =>
          useOrdersFilterStore
            .getState()
            .setScrollTop(event.currentTarget.scrollTop)
        }
        className="min-h-0 flex-1 overflow-y-auto pb-20 lg:pb-0"
      >
        {body}
      </div>
      {draft ? (
        <HistoryDialog
          title="Filters"
          anchor={anchor}
          onClose={() => setDraft(null)}
          onClear={() =>
            setDraft({
              ...DEFAULT_ORDERS_FILTER,
              query: draft.query,
              sort: draft.sort,
            })
          }
        >
          <div className="grid gap-4">
            <label className="flex min-h-11 items-center justify-between gap-3">
              My orders
              <input
                type="checkbox"
                className="size-5 accent-primary"
                checked={draft.mine}
                onChange={(e) => setDraft({ ...draft, mine: e.target.checked })}
              />
            </label>
            {filter.awaitingPayment ||
            orders?.some((order) => order.order_number) ? (
              <label className="flex min-h-11 items-center justify-between gap-3">
                Awaiting payment
                <input
                  type="checkbox"
                  className="size-5 accent-primary"
                  checked={draft.awaitingPayment}
                  onChange={(e) =>
                    setDraft({ ...draft, awaitingPayment: e.target.checked })
                  }
                />
              </label>
            ) : null}
            {serviceTypes.length > 1 ? (
              <label className="grid gap-2 text-sm">
                Service type
                <select
                  className="h-11 rounded-md border border-outline-variant bg-surface px-3"
                  value={draft.serviceType ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, serviceType: e.target.value || null })
                  }
                >
                  <option value="">All types</option>
                  {serviceTypes.map((type) => (
                    <option key={type.name} value={type.name}>
                      {type.service_type_name || type.name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            {floors.length > 1 ? (
              <label className="grid gap-2 text-sm">
                Floor
                <select
                  className="h-11 rounded-md border border-outline-variant bg-surface px-3"
                  value={draft.floor ?? ""}
                  onChange={(e) =>
                    setDraft({ ...draft, floor: e.target.value || null })
                  }
                >
                  <option value="">All floors</option>
                  {floors.map((floor) => (
                    <option key={floor.name} value={floor.name}>
                      {floor.floor_name}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}
            <Button
              className="w-full"
              onClick={() => {
                setFilter(draft);
                setDraft(null);
              }}
            >
              Apply
            </Button>
          </div>
        </HistoryDialog>
      ) : null}
    </section>
  );
}
