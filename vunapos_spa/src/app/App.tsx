import { resolveNavigation } from "../components/layout/navItems";
import { ReturnHistory } from "../features/returns/ReturnHistory";
import { useHeldInvoicesView } from "../features/pos/hooks/useHeldInvoicesView";
import { profileNavigation } from "../components/layout/profileNavigation";
import { useEffect, useRef, useState } from "react";
import { useFrappePostCall } from "frappe-react-sdk";

import { AppShell } from "../components/layout/AppShell";
import type { OrderType } from "../components/layout/Header";
import {
  useNavigationStore,
  navigateToPosPage, replacePosPage,
} from "../lib/stores/navigationStore";
import { StockOperationsPage } from "../features/stock/StockOperationsPage";
import { useStockAccess } from "../features/stock/useStockAccess";
import { InstallPrompt } from "../components/InstallPrompt";
import { PrintFeedback } from "../components/PrintFeedback";
import { POSHomePage } from "../features/pos/POSHomePage";
import { SalespersonPinLock } from "../features/pos/components/SalespersonPinLock";
import { PinStartupGate } from "../features/pos/components/PinStartupGate";
import { PosStartupLoading } from "../features/pos/components/PosStartupLoading";
import { useBootstrapData } from "../features/pos/hooks/useBootstrapData";
import { AppProviders } from "./AppProviders";
import { AuthGate } from "./AuthGate";
import { BootstrapGate } from "./BootstrapGate";
import { ConnectivityMonitor } from "./ConnectivityMonitor";
import { PosModeSwitch } from "./PosModeSwitch";
import { PosOpeningGate } from "./PosOpeningGate";
import { RestaurantApp } from "../features/restaurant/RestaurantApp";
import { KioskApp } from "../features/kiosk/KioskApp";
import { TableOrderApp } from "../features/tableOrder/TableOrderApp";
import { tableTokenFromPath } from "../features/tableOrder/tableOrderFlow";
import {
  VunaApiError,
  refreshSalespersonPin,
  vunaMethods,
} from "../services/vunaApi";
import { useUiFeedbackStore } from "../features/pos/stores/uiFeedbackStore";

export function App() {
  // A guest who scanned a table's QR code: never signed in, never the staff app.
  const tableToken = tableTokenFromPath(window.location.pathname);
  if (tableToken) return <TableOrderApp token={tableToken} />;
  return (
    <AppProviders>
      <AuthGate>
        <BootstrapGate>
          <PrintFeedback />
          <PosModeSwitch
            retail={
              <PosOpeningGate>
                <AuthenticatedApp />
              </PosOpeningGate>
            }
            restaurant={<RestaurantApp />}
            kiosk={<KioskApp />}
          />
        </BootstrapGate>
      </AuthGate>
    </AppProviders>
  );
}

function AuthenticatedApp() {
  const heldInvoices = useHeldInvoicesView();
  const bootstrap = useBootstrapData();
  const defaultOrderType =
    bootstrap.data?.default_order_type || "Sales Invoice";
  const [selectedOrderType, setSelectedOrderType] = useState<{
    defaultOrderType: OrderType;
    value: OrderType;
  } | null>(null);
  const activePage = useNavigationStore((state) => state.activePage);
  const { stock, stockScope, loading: stockPending } = useStockAccess(bootstrap.data);
  const features = {...profileNavigation(bootstrap.data), allowStockReceiving: Boolean(
    stock?.can_request || stock?.can_receive || stock?.can_view_requests || stock?.can_view_entries || stock?.can_create_entry)};
  const navigation = resolveNavigation(features, "Retail");
  const denied = !!bootstrap.data && !navigation.allows(activePage);
  const fallback = navigation.fallback;
  useEffect(() => {
    if (denied && !(activePage === "End Transit" && stockPending)) replacePosPage(fallback);
  }, [denied, activePage, stockPending, fallback]);
  const [salesperson, setSalesperson] = useState<{
    name: string;
    displayName: string;
    token: string;
    expiresAt: number;
  } | null>(null);
  const [salespersonUnlocked, setSalespersonUnlocked] = useState(false);
  const refreshSalespersonCall = useFrappePostCall(
    vunaMethods.refreshSalespersonPin
  );
  const lastActivityAt = useRef(0);
  const refreshInFlight = useRef(false);
  const showToast = useUiFeedbackStore((state) => state.showToast);
  const orderType =
    selectedOrderType?.defaultOrderType === defaultOrderType
      ? selectedOrderType.value
      : defaultOrderType;
  const salespersonPinEnabled = Boolean(bootstrap.data?.enable_salesperson_pin);
  const salespersonLocked = salespersonPinEnabled && !salespersonUnlocked;

  useEffect(() => {
    if (!salespersonPinEnabled || !salespersonUnlocked || !salesperson) return;
    const markActive = () => {
      lastActivityAt.current = Date.now();
    };
    const events = ["pointerdown", "keydown", "touchstart"] as const;
    events.forEach((event) =>
      window.addEventListener(event, markActive, { passive: true })
    );
    const timer = window.setInterval(() => {
      const now = Date.now();
      if (now >= salesperson.expiresAt) {
        setSalespersonUnlocked(false);
        showToast({
          type: "info",
          message:
            "Your salesperson PIN session expired. Verify your PIN to continue.",
        });
        return;
      }
      const activeRecently = now - lastActivityAt.current < 5 * 60 * 1000;
      const refreshDue = salesperson.expiresAt - now <= 2 * 60 * 1000;
      if (
        !activeRecently ||
        !refreshDue ||
        refreshInFlight.current ||
        !bootstrap.data?.pos_profile
      )
        return;
      refreshInFlight.current = true;
      void refreshSalespersonPin(refreshSalespersonCall.call, {
        pos_profile: bootstrap.data.pos_profile,
        token: salesperson.token,
      })
        .then((result) => {
          setSalesperson((current) =>
            current
              ? {
                  ...current,
                  token: result.token,
                  expiresAt: Date.now() + result.expires_in * 1000,
                }
              : current
          );
          lastActivityAt.current = 0;
        })
        .catch((reason) => {
          if (
            reason instanceof VunaApiError &&
            ["PIN_TOKEN_INVALID", "PIN_TOKEN_REQUIRED"].includes(
              reason.code || ""
            )
          ) {
            setSalespersonUnlocked(false);
            showToast({
              type: "info",
              message:
                "Your salesperson PIN session expired. Verify your PIN to continue.",
            });
          }
        })
        .finally(() => {
          refreshInFlight.current = false;
        });
    }, 10_000);
    return () => {
      events.forEach((event) => window.removeEventListener(event, markActive));
      window.clearInterval(timer);
    };
  }, [
    bootstrap.data?.pos_profile,
    refreshSalespersonCall.call,
    salesperson,
    salespersonPinEnabled,
    salespersonUnlocked,
    showToast,
  ]);

  // The local profile read is asynchronous. Do not start the selling screen
  // with PIN implicitly disabled while that first read is still pending.
  if (!bootstrap.data) return <PosStartupLoading />;

  return (
    <PinStartupGate
      locked={salespersonLocked}
      fallback={
        <SalespersonPinLock
          enabled
          posProfile={bootstrap.data?.pos_profile}
          pinUsers={bootstrap.data?.pin_users}
          onVerified={(name, displayName, token, expiresIn) => {
            setSalesperson({
              name,
              displayName,
              token,
              expiresAt: Date.now() + expiresIn * 1000,
            });
            lastActivityAt.current = 0;
            setSalespersonUnlocked(true);
          }}
        />
      }
    >
      <>
        <ConnectivityMonitor />
        <AppShell
          heldCount={heldInvoices.length}
          onOpenHeld={activePage === "Home" && navigation.allows("Invoices") &&
            (bootstrap.data?.allow_order_type_change !== false || defaultOrderType !== "Sales Order") ? () => {
              window.localStorage.setItem("vunapos.invoices-tab", "issues");
              navigateToPosPage("Invoices");
            } : undefined}
          allowOrderTypeChange={bootstrap.data?.allow_order_type_change}
          cashier={bootstrap.data?.current_user}
          features={features}
          orderType={activePage === "Home" ? orderType : undefined}
          onOrderTypeChange={(value) => {
            setSelectedOrderType({ defaultOrderType, value });
            navigateToPosPage("Home");
          }}
          posProfile={bootstrap.data?.pos_profile}
          warehouse={bootstrap.data?.warehouse}
          salesperson={salesperson}
          salespersonPinEnabled={salespersonPinEnabled}
          salespersonLocked={salespersonLocked}
          onLockSalesperson={() => setSalespersonUnlocked(false)}
        >
          {denied ? <PosStartupLoading/> : activePage === "Return Requests" && bootstrap.data?.pos_profile ? <ReturnHistory key={bootstrap.data.pos_profile} profile={bootstrap.data.pos_profile}/> : activePage === "End Transit" ? (
            stock &&
            (stock.can_request || stock.can_receive || stock.can_view_requests || stock.can_view_entries || stock.can_create_entry) &&
            bootstrap.data?.pos_profile ? (
              <StockOperationsPage
                key={stockScope}
                profile={bootstrap.data.pos_profile}
                warehouse={stock.warehouse}
                canReceive={stock.can_receive}
                canStartRequest={stock.can_request}
                workflow={stock.request_workflow}
                canCreateEntry={stock.can_create_entry}
                canViewEntries={stock.can_view_entries}
                canViewRequests={stock.can_view_requests}
                user={bootstrap.data.current_user || ""}
                atTop={bootstrap.data.new_item_position !== "Bottom"}
              />
            ) : (
              <p className="p-4">
                Stock operations are disabled or you do not have the required
                permissions for this POS Profile.
              </p>
            )
          ) : (
            <POSHomePage
              bootstrap={bootstrap}
              orderType={orderType}
              salesperson={salesperson}
              salespersonLocked={salespersonLocked}
              onSalespersonVerified={(verified) => {
                setSalesperson({
                  name: verified.name,
                  displayName: verified.displayName,
                  token: verified.token,
                  expiresAt: Date.now() + verified.expiresIn * 1000,
                });
                lastActivityAt.current = 0;
                setSalespersonUnlocked(true);
              }}
              onLockSalesperson={() => setSalespersonUnlocked(false)}
            />
          )}
        </AppShell>
        <InstallPrompt />
      </>
    </PinStartupGate>
  );
}
