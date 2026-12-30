import { profileNavigation } from "../../components/layout/profileNavigation";
import { ReturnHistory } from "../returns/ReturnHistory";
import { KitchenPrinting } from "./components/KitchenPrinting";
import { useKitchenSound } from "./hooks/useKitchenSound";
import { RestaurantPinProvider } from "./components/RestaurantPinProvider";
import { useRestaurantPin } from "./pinContext";
import { useEffect, useRef, useState } from "react";
import { StockOperationsPage } from "../stock/StockOperationsPage";
import { useStockAccess } from "../stock/useStockAccess";
import { useCheckoutQueueRealtime } from "../pos/hooks/useCheckoutQueueRealtime";
import { useConfigurationRealtime } from "../pos/hooks/useConfigurationRealtime";
import { refreshPaymentModes } from "../../lib/cacheEngine";
import { useUiFeedbackStore } from "../pos/stores/uiFeedbackStore";
import { pendingBillMessage } from "./billQueue";

import { AppShell } from "../../components/layout/AppShell";
import {
  navigateToPosPage,
  replacePosPage,
  useNavigationStore,
  getRestaurantSessionFromPath,
  getOrderFromPath,
  navigateToOrder,
  navigateToRestaurantSession,
} from "../../lib/stores/navigationStore";
import { InstallPrompt } from "../../components/InstallPrompt";
import { ConnectivityMonitor } from "../../app/ConnectivityMonitor";
import { useBootstrapData } from "../pos/hooks/useBootstrapData";
import { PosStartupLoading } from "../pos/components/PosStartupLoading";
import { CloseShiftPage } from "../pos/components/CloseShiftPage";
import { UserProfilePage } from "../pos/components/UserProfilePage";
import { FloorEditor } from "./components/FloorEditor";
import { QrCodesPage } from "./components/QrCodesPage";
import { FloorView } from "./components/FloorView";
import { OrderScreen } from "./components/OrderScreen";
import { SessionScreen } from "./components/SessionScreen";
import { OrdersPage } from "./components/OrdersPage";
import { KitchenPage } from "./components/KitchenPage";
import { RestaurantToast } from "./components/RestaurantToast";
import { WaiterReadyAlerts } from "./components/WaiterReadyAlerts";
import { SoundActivationButton } from "./components/SoundActivationButton";
import { SharedRestaurantPages } from "./components/SharedRestaurantPages";
import { draftScope, useOrderDraftStore } from "./stores/orderDraftStore";
import {
  isRestaurantPageAllowed,
  restaurantRoleLabel,
  isKitchenOnlyUser,
  needsRestaurantShift,
} from "./restaurantRoles";

// All selling users own shifts; only kitchen-only operators bypass opening.
export function RestaurantApp() {
  const bootstrap = useBootstrapData();
  const canTakePayment = Boolean(bootstrap.data?.can_take_payment);
  const requireShift = needsRestaurantShift(
    bootstrap.data?.restaurant_roles,
    canTakePayment,
    bootstrap.data?.can_manage_restaurant
  );
  if (!bootstrap.data) return <PosStartupLoading />;
  return (
    <RestaurantPinProvider
      key={`${bootstrap.data.current_user}:${bootstrap.data.pos_profile}`}
      bootstrap={bootstrap.data}
      requireShift={requireShift}
      kitchenOnly={isKitchenOnlyUser(
        bootstrap.data.restaurant_roles || [],
        bootstrap.data.can_manage_restaurant
      )}
    >
      <RestaurantShell canTakePayment={requireShift && canTakePayment} />
    </RestaurantPinProvider>
  );
}

function RestaurantShell({ canTakePayment }: { canTakePayment: boolean }) {
  const bootstrap = useBootstrapData();
  const pin = useRestaurantPin();
  const [printerToolbar, setPrinterToolbar] = useState<HTMLDivElement | null>(
    null
  );
  const kitchenSound = useKitchenSound(
    "newKot",
    bootstrap.data?.restaurant?.sound_settings
  );
  const user = bootstrap.data?.current_user;
  const profile = bootstrap.data?.pos_profile;
  useConfigurationRealtime(async events => {
    if (!canTakePayment || !profile || !events.some(e => e.doctype === "Mode of Payment")) return;
    try {
      await refreshPaymentModes(profile);
    } catch {
      useUiFeedbackStore.getState().showToast({ type: "error", message: "Could not refresh checkout payment methods." });
    }
  });
  useCheckoutQueueRealtime(event => {
    if (!canTakePayment || !profile || event.pos_profile !== profile) return;
    if (event.opening_entry && bootstrap.data?.session?.opening_entry &&
      event.opening_entry !== bootstrap.data.session.opening_entry) return;
    if (event.status === "Queued" || event.status === "Processing") return;
    useOrderDraftStore.getState().markOrdersChanged();
    const submitted = event.status === "Submitted";
    useUiFeedbackStore.getState().showToast({
      type: submitted ? "info" : "error",
      message: submitted ? `Bill ${event.invoice_name} submitted. The receipt is available in Sales History.`
        : pendingBillMessage({ name: event.invoice_name, docstatus: 0, queue_status: event.status }),
    });
  });
  const scope = useOrderDraftStore((state) => state.scope);
  const storageError = useOrderDraftStore((state) => state.storageError);
  const savedDraft = useOrderDraftStore((state) => state.draft);
  useEffect(() => {
    if (user && profile)
      useOrderDraftStore.getState().activateScope(user, profile);
  }, [user, profile]);
  const activePage = useNavigationStore((s) => s.activePage);
  const currentPath = useNavigationStore((s) => s.currentPath);
  const sessionName = getRestaurantSessionFromPath(currentPath);
  const lastOrderPath = useRef("");
  useEffect(() => {
    if (activePage === "Order" || activePage === "Home") lastOrderPath.current = currentPath;
    else if (activePage !== "End Transit") lastOrderPath.current = "";
  }, [activePage, currentPath]);
  const roles = bootstrap.data?.restaurant_roles || [];
  const canManageShift = needsRestaurantShift(
    roles,
    canTakePayment,
    bootstrap.data?.can_manage_restaurant
  );
  const kitchenOnly = isKitchenOnlyUser(
    roles,
    bootstrap.data?.can_manage_restaurant
  );
  const { stock, loading: loadingStock, stockScope } = useStockAccess(bootstrap.data, !kitchenOnly);
  const waitingForStock = activePage === "End Transit" && loadingStock;
  const features = {
    allowStockReceiving: Boolean(stock?.can_request || stock?.can_receive || stock?.can_view_requests || stock?.can_view_entries || stock?.can_create_entry),
    canTakePayment,
    canManageShift,
    kitchenOnly,
    ...profileNavigation(bootstrap.data,canTakePayment),
    canManageRestaurant: Boolean(bootstrap.data?.can_manage_restaurant),
    allowCustomerCreation: bootstrap.data?.allow_customer_creation !== false,
  };
  const isAllowedPage = isRestaurantPageAllowed(
    activePage,
    canTakePayment,
    features
  );

  useEffect(() => {
    // Disabled profile features and pages the user can't use return to selling.
    if (!isAllowedPage && !waitingForStock) replacePosPage(kitchenOnly ? (features.allowKitchen ? "Kitchen" : "Profile") : "Home");
  }, [isAllowedPage, kitchenOnly, features.allowKitchen, waitingForStock]);

  const posProfile = bootstrap.data?.pos_profile;

  if (!user || !profile || scope !== draftScope(user, profile))
    return <PosStartupLoading />;

  return (
    <>
      <ConnectivityMonitor />
      <AppShell
        headerActions={
          <>
            {activePage === "Kitchen" && <SoundActivationButton sound={kitchenSound} />}
            {!kitchenOnly && (
              <WaiterReadyAlerts
                showActivation={activePage !== "Kitchen"}
                key={`${user}:${profile}`}
                user={user}
                soundSettings={bootstrap.data?.restaurant?.sound_settings}
              />
            )}
          </>
        }
        mode="Restaurant"
        kitchenPrintWorker={
          posProfile && (
            <KitchenPrinting
              user={user}
              posProfile={posProfile}
              kitchenPage={activePage === "Kitchen"}
              sound={kitchenSound}
              toolbarTarget={printerToolbar}
            />
          )
        }
        cashier={bootstrap.data?.current_user}
        salesperson={
          pin.identity
            ? {
                name: pin.identity.name,
                displayName: pin.identity.displayName,
                token: pin.identity.token,
              }
            : null
        }
        salespersonPinEnabled={
          bootstrap.data?.enable_salesperson_pin && !kitchenOnly
        }
        salespersonLocked={!pin.identity}
        onLockSalesperson={pin.lock}
        features={features}
        posProfile={posProfile}
        warehouse={bootstrap.data?.warehouse}
      >
        {storageError &&
        !savedDraft &&
        ["Home", "Order"].includes(activePage) ? (
          <p role="alert" className="p-6 text-error">
            {storageError}
          </p>
        ) : waitingForStock ? (
          <p role="status" className="p-4">Checking stock access…</p>
        ) : !isAllowedPage ? null : activePage === "Return Requests" ? <ReturnHistory key={profile} profile={profile}/> : activePage === "End Transit" && stock ? (
          <StockOperationsPage key={stockScope} profile={profile} warehouse={stock.warehouse}
            canReceive={stock.can_receive} canViewRequests={stock.can_view_requests}
            canCreateEntry={stock.can_create_entry}
            canViewEntries={stock.can_view_entries}
            canStartRequest={stock.can_request} workflow={stock.request_workflow}
            user={user} atTop={bootstrap.data?.new_item_position !== "Bottom"}
            backToPOS={() => {
              const session = getRestaurantSessionFromPath(lastOrderPath.current);
              const order = getOrderFromPath(lastOrderPath.current);
              if (session) navigateToRestaurantSession(session, { resumeRound: true });
              else if (order) navigateToOrder(order);
              else navigateToPosPage("Home");
            }}
          />
        ) : [
            "Invoices",
            "Payments",
            "Customers",
          ].includes(activePage) && bootstrap.data ? (
          <SharedRestaurantPages
            page={activePage}
            path={currentPath}
            bootstrap={bootstrap.data}
          />
        ) : activePage === "Profile" ? (
          <UserProfilePage
            bootstrap={bootstrap.data}
            roleLabel={restaurantRoleLabel(bootstrap.data?.restaurant_roles)}
            onCloseShift={
              canManageShift
                ? () => navigateToPosPage("Close Shift")
                : undefined
            }
          />
        ) : activePage === "Close Shift" && canManageShift && posProfile ? (
          <CloseShiftPage
            status={bootstrap.data?.session?.status}
            currency={bootstrap.data?.currency}
            posProfile={posProfile}
            onBack={() => navigateToPosPage("Floor")}
          />
        ) : activePage === "Floor Editor" ? (
          <FloorEditor posProfile={posProfile} />
        ) : activePage === "QR Codes" ? (
          <QrCodesPage posProfile={posProfile} />
        ) : activePage === "Orders" ? (
          <OrdersPage posProfile={posProfile} />
        ) : activePage === "Kitchen" ? (
          <KitchenPage
            posProfile={posProfile}
            sound={kitchenSound}
            printerControlsRef={setPrinterToolbar}
          />
        ) : activePage === "Order" && getOrderFromPath(currentPath) ? (
          <OrderScreen posProfile={posProfile} />
        ) : activePage === "Order" || activePage === "Home" ? (
          <SessionScreen
            key={sessionName || "new-sale"}
            sessionName={sessionName}
            posProfile={posProfile}
            allowCustomerCreation={features.allowCustomerCreation}
          />
        ) : (
          <FloorView posProfile={posProfile} />
        )}
      </AppShell>
      <RestaurantToast />
      <InstallPrompt />
    </>
  );
}
