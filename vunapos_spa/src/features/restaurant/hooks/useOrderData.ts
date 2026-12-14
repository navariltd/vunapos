import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { FrappeContext, useFrappePostCall } from "frappe-react-sdk";

import {
  VunaApiError,
  getMenu,
  getMenuStockBalances,
  getTableStatus,
  listRestaurantOrders,
  listRestaurantSessions,
  vunaMethods,
} from "../../../services/vunaApi";
import { deriveTableStatuses } from "../tableStatus";
import type { MenuDTO } from "../types";
import { subscribeMenuStock, updateMenuBalances } from "../menuStockRealtime";
import { usePolledData } from "./usePolledData";
import { useConfigurationRealtime } from "../../pos/hooks/useConfigurationRealtime";

// Table status for the floor, polled while the floor is on screen.
export function useTableStatus(posProfile?: string) {
  const call = useFrappePostCall(vunaMethods.getTableStatus);
  const fetcher = useCallback(
    () => getTableStatus(call.call, posProfile || ""),
    [call.call, posProfile]
  );
  const result = usePolledData(
    posProfile ? `status:${posProfile}` : null,
    fetcher
  );
  const statuses = useMemo(
    () => deriveTableStatuses(result.data ?? []),
    [result.data]
  );
  return { ...result, statuses };
}

// All open orders for the Orders page, polled while it is on screen. The page
// filters them on this device (ordersFilter.ts).
export function useOpenOrders(posProfile?: string) {
  const call = useFrappePostCall(vunaMethods.listRestaurantOrders);
  const sessionsCall = useFrappePostCall(vunaMethods.listRestaurantSessions);
  const fetcher = useCallback(async () => {
    const [orders, sessions] = await Promise.all([
      listRestaurantOrders(call.call, {
        pos_profile: posProfile || "",
        status: "Open",
      }),
      listRestaurantSessions(sessionsCall.call, posProfile || ""),
    ]);
    return [
      ...orders.filter((order) => !order.restaurant_session),
      ...sessions.map((session) => ({
        name: session.name,
        restaurant_session: session.name,
        preparation_status: session.preparation_status,
        billing_pending: session.status === "Settling",
        status: "Open" as const,
        service_type: session.service_type,
        table: session.tables[0]?.table ?? null,
        table_label:
          session.tables.map((table) => table.table_label).join(" + ") || null,
        customer: session.customer,
        pax: session.guest_count,
        waiter: session.waiter,
        waiter_name: session.waiter_name,
        kiosk_status: session.kiosk_status ?? null,
        order_source: session.order_source ?? null,
        qr_status: session.qr_status ?? null,
        order_number: session.order_number ?? null,
        sales_orders: session.sales_orders ?? [],
        opened_at: session.opened_at,
        invoice_doctype: null,
        invoice: null,
        modified: session.modified,
      })),
    ];
  }, [call.call, sessionsCall.call, posProfile]);
  return usePolledData(posProfile ? `orders:${posProfile}` : null, fetcher);
}

// The menu for an order's service type and table (floor). Reloads when either
// changes; `reload` fetches it again after MENU_ITEM_NOT_AVAILABLE.
export function useMenu(
  posProfile?: string,
  serviceType?: string | null,
  table?: string | null,
  customer?: string | null,
  priceList?: string | null,
  enabled = true
) {
  const call = useFrappePostCall(vunaMethods.getMenu);
  const { call: balanceCall } = useFrappePostCall(vunaMethods.getMenuStockBalances);
  const socket = useContext(FrappeContext)?.socket;
  const [revision, setRevision] = useState(0);
  useConfigurationRealtime(async (event) => {
    if (
      [
        "Restaurant Menu",
        "Menu Section",
        "Kitchen Station",
        "Restaurant Availability",
        "Restaurant Modifier Group",
        "Item",
        "Item Price",
        "Pricing Rule",
        "Price List",
      ].includes(event.doctype || "")
    )
      setRevision((current) => current + 1);
  });
  const key =
    enabled && posProfile && serviceType
      ? `${posProfile}|${serviceType}|${table || ""}|${customer || ""}|${
          priceList || ""
        }|${revision}`
      : null;
  const [result, setResult] = useState<{
    key: string;
    menu: MenuDTO | null;
    error: string | null;
    code: string | null;
    loadedAt?: number;
  } | null>(null);

  useEffect(() => {
    if (!key || !posProfile || !serviceType) return undefined;
    let active = true;
    let unsubscribe: (() => void) | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const fetchMenu = (background: boolean) => void getMenu(call.call, {
      pos_profile: posProfile,
      service_type: serviceType,
      table,
      customer,
      price_list: priceList,
    })
      .then((menu) => {
        if (!active) return;
        unsubscribe?.();
        setResult({ key, menu, error: null, code: null, loadedAt: Date.now() });
        const snapshot = menu.stock_snapshot;
        const mapping = snapshot?.mapping_revision;
        if (!socket || !snapshot || !mapping || snapshot.version !== 1 || !Object.keys(snapshot.balances).length) return;
        const apply = (ids: string[], reply: Parameters<typeof updateMenuBalances>[2], verifiedUntil?: number) =>
          setResult(prev => prev?.key === key && prev.menu?.stock_snapshot?.mapping_revision === mapping
            ? { ...prev, menu: updateMenuBalances(prev.menu, ids, reply, verifiedUntil) } : prev);
        unsubscribe = subscribeMenuStock(socket, snapshot,
          ids => getMenuStockBalances(balanceCall, posProfile, mapping, ids), apply,
          (error, ids) => {
            if (error instanceof VunaApiError && error.code === "MENU_STOCK_MAPPING_EXPIRED") {
              unsubscribe?.();
              setRevision(value => value + 1);
            } else {
              // Unconfirmed balances fall back to the existing server-side cart check.
              apply(ids, { mapping_revision: mapping, expires: snapshot.expires, balances: {} });
            }
          });
      })
      .catch((error: unknown) => {
        if (!active || background) return;
        setResult({
          key,
          menu: null,
          error:
            error instanceof Error
              ? error.message
              : "The menu could not be loaded.",
          code: error instanceof VunaApiError ? error.code || null : null,
        });
      }).finally(() => {
        // Legacy menus have no balance subscription and still need their original refresh.
        if (active && !unsubscribe) timer = setTimeout(() => fetchMenu(true), 45000);
      });
    fetchMenu(false);
    return () => {
      active = false;
      unsubscribe?.();
      clearTimeout(timer);
    };
  }, [call.call, balanceCall, socket, key, posProfile, serviceType, table, customer, priceList]);

  const reload = useCallback(() => setRevision((current) => current + 1), []);
  const current = result?.key === key ? result : null;
  const expiresAfter = current?.menu?.availability_refresh_after;
  useEffect(() => {
    if (!expiresAfter || !Number.isFinite(expiresAfter)) return;
    const timer = window.setTimeout(
      reload,
      Math.min(expiresAfter * 1000, 2_147_000_000)
    );
    return () => window.clearTimeout(timer);
  }, [expiresAfter, current?.loadedAt, reload]);
  return {
    menu: current?.menu ?? null,
    error: current?.error ?? null,
    errorCode: current?.code ?? null,
    isLoading: Boolean(key) && !current,
    reload,
  };
}
