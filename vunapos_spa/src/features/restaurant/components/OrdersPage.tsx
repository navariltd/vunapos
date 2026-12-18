import { useMemo } from "react";
import { ArrowDownUp, ChevronRight, Search } from "lucide-react";

import { Button } from "../../../components/ui/Button";
import { EmptyState } from "../../../components/ui/EmptyState";
<<<<<<< HEAD
import { cn } from "../../../lib/cn";
=======
import { HistoryDialog } from "../../pos/components/SubmittedInvoiceHistory";
import { DEFAULT_ORDERS_FILTER, type OrdersFilter } from "../ordersFilter";
import { soldByLabel } from "../soldBy";
>>>>>>> 61caedb (feat(restaurant): show the salesperson instead of the device user)
import {
  navigateToOrder,
  navigateToRestaurantSession,
} from "../../../lib/stores/navigationStore";
import { useBootstrapData } from "../../pos/hooks/useBootstrapData";
import { useFloorPlan } from "../hooks/useFloorPlan";
import { useNow } from "../hooks/useNow";
import { useOpenOrders } from "../hooks/useOrderData";
import { filterOrders, isAwaitingPayment, isFiltered, isPaidKioskOrder, isPendingQrOrder, orderSourceLabel } from "../ordersFilter";
import { useOrdersFilterStore } from "../stores/ordersFilterStore";
import { elapsedLabel, sortedServiceTypes } from "../tableStatus";
import { ClearTableButton } from "./ClearTableButton";
import { NewOrderButton } from "./NewOrderButton";
import { kitchenStatusClass } from "../kitchenStatus";

const chipClass = (active: boolean) =>
  cn(
    "h-9 shrink-0 rounded-full border px-3 text-sm font-medium transition-colors",
    active
      ? "border-primary bg-primary text-on-primary"
      : "border-outline-variant text-on-surface-variant hover:bg-surface-container"
  );

// Open orders, polled while the page is on screen. Search, sort and filters run on
// this device and are kept while an order is open.
export function OrdersPage({ posProfile }: { posProfile?: string }) {
  const bootstrap = useBootstrapData();
  const filter = useOrdersFilterStore((s) => s.filter);
  const setFilter = useOrdersFilterStore((s) => s.setFilter);
  const clearFilters = useOrdersFilterStore((s) => s.clearFilters);
  const { data: orders, error, isLoading, refresh } = useOpenOrders(posProfile);
  const { plan } = useFloorPlan(posProfile);
  const now = useNow();
  const serviceTypes = sortedServiceTypes(
    bootstrap.data?.restaurant?.service_types ?? []
  );
  const currentUser = bootstrap.data?.current_user;

  const floors = (plan?.floors ?? []).filter((floor) => floor.is_active);
  const floorOfTable = useMemo(
    () =>
      new Map(
        (plan?.floors ?? []).flatMap((floor) =>
          floor.tables.map((table) => [table.name, floor.name] as const)
        )
      ),
    [plan]
  );
  const visible = useMemo(
    () =>
      orders
        ? filterOrders(orders, filter, { currentUser, floorOfTable })
        : null,
    [currentUser, filter, floorOfTable, orders]
  );
  const filtered = isFiltered(filter);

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
<<<<<<< HEAD
      <ul className="min-w-0 divide-y divide-outline-variant overflow-hidden rounded-md border border-outline-variant bg-surface">
        {visible.map((order) => (
          <li key={order.name} className="flex min-w-0 items-center">
            <button
              type="button"
              className="flex min-h-16 w-full min-w-0 flex-1 items-center gap-3 px-3 py-2 text-left hover:bg-surface-container-low sm:px-4"
              onClick={() =>
                order.restaurant_session
                  ? navigateToRestaurantSession(order.restaurant_session)
                  : navigateToOrder(order.name)
              }
            >
              <span
                className={`flex size-11 shrink-0 items-center justify-center rounded-md text-sm font-semibold text-on-surface ${
                  isPendingQrOrder(order)
                    ? "bg-status-qr-container"
                    : isPaidKioskOrder(order)
                      ? "bg-status-paid-container"
                      : "bg-status-occupied-container"
                }`}
              >
                {order.table_label || "—"}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium text-on-surface">
                  {order.order_number ? `Order ${order.order_number} · ` : ""}
                  {order.table_label
                    ? `Table ${order.table_label}`
                    : order.service_type}
                  <span className="font-normal text-on-surface-variant">
                    {" "}
                    · {order.name}
=======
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
>>>>>>> 61caedb (feat(restaurant): show the salesperson instead of the device user)
                  </span>
                </span>
                <span className="block truncate text-xs text-on-surface-variant">
                  {[
                    orderSourceLabel(order),
                    order.table_label ? order.service_type : null,
                    order.pax
                      ? `${order.pax} ${order.pax === 1 ? "guest" : "guests"}`
                      : null,
                    // A pending QR order has no waiter until someone accepts it.
                    isPendingQrOrder(order) ? null : order.waiter_name || order.waiter,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </span>
              <span className="flex shrink-0 flex-col items-end gap-1">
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
                {order.billing_pending ? <span className="rounded-full bg-amber-100 px-2 py-1 text-xs font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-200">Billing pending</span> : null}
                <span className="text-xs font-medium text-on-surface-variant">
                  {elapsedLabel(order.opened_at, now)}
                </span>
                {order.preparation_status &&
                order.preparation_status !== "No preparation" ? (
                  <span
                    title="Preparation across stations you can access"
                    className={`rounded-full px-2 py-1 text-xs font-semibold ${kitchenStatusClass(
                      order.preparation_status
                    )}`}
                  >
                  Kitchen: {order.preparation_status}
                  </span>
                ) : null}
              </span>
              <ChevronRight
                className="size-4 shrink-0 text-on-surface-variant"
                aria-hidden="true"
              />
            </button>
            {isPaidKioskOrder(order) && order.restaurant_session && order.table_label ? (
              <span className="shrink-0 pr-3 sm:pr-4">
                <ClearTableButton
                  session={order.restaurant_session}
                  tableLabels={order.table_label}
                  onCleared={() => void refresh()}
                />
              </span>
            ) : null}
          </li>
        ))}
      </ul>
    );
  }

  return (
    <section className="flex h-full min-h-0 min-w-0 flex-col gap-3 overflow-y-auto p-4 pb-[84px] lg:pb-4">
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
            placeholder="Table, order number or customer"
            className="h-11 w-full rounded-md border border-outline-variant bg-surface pl-9 pr-3 text-sm text-on-surface outline-none focus:border-primary"
            onChange={(event) => setFilter({ query: event.target.value })}
          />
        </label>
        <Button
          variant="ghost"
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
          <span className="text-sm">
            {filter.sort === "oldest" ? "Oldest" : "Newest"}
          </span>
        </Button>
      </div>

      <div
        className="flex min-w-0 gap-2 overflow-x-auto overscroll-x-contain pb-1"
        role="group"
        aria-label="Filter orders"
      >
        <button
          type="button"
          aria-pressed={filter.mine}
          className={chipClass(filter.mine)}
          onClick={() => setFilter({ mine: !filter.mine })}
        >
          My orders
        </button>
        {filter.awaitingPayment || orders?.some((order) => order.order_number) ? (
          <button
            type="button"
            aria-pressed={filter.awaitingPayment}
            className={chipClass(filter.awaitingPayment)}
            onClick={() => setFilter({ awaitingPayment: !filter.awaitingPayment })}
          >
            Awaiting payment
          </button>
        ) : null}
        {serviceTypes.length > 1 ? (
          <>
            <span
              className="my-1 w-px shrink-0 bg-outline-variant"
              aria-hidden="true"
            />
            {[null, ...serviceTypes.map((type) => type.name)].map((value) => (
              <button
                key={value ?? "all"}
                type="button"
                aria-pressed={filter.serviceType === value}
                className={chipClass(filter.serviceType === value)}
                onClick={() => setFilter({ serviceType: value })}
              >
                {value ?? "All types"}
              </button>
            ))}
          </>
        ) : null}
        {floors.length > 1 ? (
          <>
            <span
              className="my-1 w-px shrink-0 bg-outline-variant"
              aria-hidden="true"
            />
            {[null, ...floors].map((floor) => (
              <button
                key={floor?.name ?? "all-floors"}
                type="button"
                aria-pressed={filter.floor === (floor?.name ?? null)}
                className={chipClass(filter.floor === (floor?.name ?? null))}
                onClick={() => setFilter({ floor: floor?.name ?? null })}
              >
                {floor?.floor_name ?? "All floors"}
              </button>
            ))}
          </>
        ) : null}
      </div>

      {error && orders ? (
        <p className="text-xs text-error" role="status">
          Orders could not be refreshed. Retrying.
        </p>
      ) : null}
      {body}
    </section>
  );
}
