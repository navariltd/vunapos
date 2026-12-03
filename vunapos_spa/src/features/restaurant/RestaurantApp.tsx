import { KitchenPrinting } from "./components/KitchenPrinting";
import { useKitchenSound } from "./hooks/useKitchenSound";
import { RestaurantPinProvider } from "./components/RestaurantPinProvider";
import { useRestaurantPin } from "./pinContext";
import { useEffect, useState } from "react";
import { BarChart3, History } from "lucide-react";

import { AppShell } from "../../components/layout/AppShell";
import { Button } from "../../components/ui/Button";
import {
  navigateToPosPage,
  navigateToShiftSlip,
  replacePosPage,
  useNavigationStore,
  getRestaurantSessionFromPath,
  getOrderFromPath,
  getShiftSlipFromPath,
} from "../../lib/stores/navigationStore";
import { InstallPrompt } from "../../components/InstallPrompt";
import { ConnectivityMonitor } from "../../app/ConnectivityMonitor";
import { useBootstrapData } from "../pos/hooks/useBootstrapData";
import { PosStartupLoading } from "../pos/components/PosStartupLoading";
import { CloseShiftPage } from "../pos/components/CloseShiftPage";
import { UserProfilePage } from "../pos/components/UserProfilePage";
import { ReportsPage } from "../reports/ReportsPage";
import { ReadOnlyReportingShell } from "../reports/components/ReadOnlyReportingShell";
import { ShiftCloseCompletion } from "../reports/components/ShiftCloseCompletion";
import { ShiftHistoryPage } from "../reports/components/ShiftHistoryPage";
import { ShiftSlipPage } from "../reports/components/ShiftSummaryDetails";
import { useReportingCapabilities } from "../reports/hooks/useReportingCapabilities";
import { useShiftCompletionStore } from "../reports/shiftCompletionStore";
import type { ReportingCapabilitiesDTO } from "../reports/types";
import { FloorEditor } from "./components/FloorEditor";
import { QrCodesPage } from "./components/QrCodesPage";
import { FloorView } from "./components/FloorView";
import { OrderScreen } from "./components/OrderScreen";
import { SessionScreen } from "./components/SessionScreen";
import { OrdersPage } from "./components/OrdersPage";
import { KitchenPage } from "./components/KitchenPage";
import { RestaurantToast } from "./components/RestaurantToast";
import { WaiterReadyAlerts } from "./components/WaiterReadyAlerts";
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
  const activePage = useNavigationStore((s) => s.activePage);
  const currentPath = useNavigationStore((s) => s.currentPath);
  const completion = useShiftCompletionStore((s) => s.completion);
  const clearCompletion = useShiftCompletionStore((s) => s.clearCompletion);

  const canTakePayment = Boolean(bootstrap.data?.can_take_payment);
  const kitchenOnly = isKitchenOnlyUser(
    bootstrap.data?.restaurant_roles || [],
    bootstrap.data?.can_manage_restaurant
  );
  const requireShift = needsRestaurantShift(
    bootstrap.data?.restaurant_roles,
    canTakePayment,
    bootstrap.data?.can_manage_restaurant
  );

  const user = bootstrap.data?.current_user;
  const posProfile = bootstrap.data?.pos_profile;
  const reporting = useReportingCapabilities(
    user,
    posProfile,
    Boolean(bootstrap.data) && !kitchenOnly
  );

  // Clear any in-memory shift completion record if user or profile changes.
  useEffect(() => {
    if (
      completion &&
      (completion.user !== user || completion.posProfile !== posProfile)
    ) {
      clearCompletion();
    }
  }, [clearCompletion, completion, posProfile, user]);

  if (!bootstrap.data) return <PosStartupLoading />;

  const activeCompletion =
    completion &&
    completion.user === user &&
    completion.posProfile === posProfile
      ? completion
      : null;

  const canViewReports = !kitchenOnly && reporting.capabilities.can_view_any_report;
  const canViewShiftHistory =
    !kitchenOnly && reporting.capabilities.can_view_own_shift_history;
  const canPrintShiftSlip =
    !kitchenOnly && reporting.capabilities.can_print_shift_slip;

  const readOnlyGateActions =
    canViewReports || canViewShiftHistory ? (
      <>
        {canViewReports ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => navigateToPosPage("Reports")}
          >
            <BarChart3 className="mr-1.5 size-3.5" />
            Reports
          </Button>
        ) : null}
        {canViewShiftHistory ? (
          <Button
            size="sm"
            variant="secondary"
            onClick={() => navigateToPosPage("Shift History")}
          >
            <History className="mr-1.5 size-3.5" />
            My Shift History
          </Button>
        ) : null}
      </>
    ) : undefined;

  const renderReadOnlyView = ({
    onOpenShiftGate,
  }: {
    onOpenShiftGate: () => void;
    onRetrySession: () => void;
  }) => {
    if (activeCompletion) {
      return (
        <ReadOnlyReportingShell
          activePage={activePage}
          user={user}
          posProfile={posProfile}
          canViewReports={canViewReports}
          canViewShiftHistory={canViewShiftHistory}
          onNavigate={(page) => {
            clearCompletion();
            navigateToPosPage(page);
          }}
          onOpenShiftGate={() => {
            clearCompletion();
            onOpenShiftGate();
          }}
        >
          <ShiftCloseCompletion
            record={activeCompletion}
            canPrintShiftSlip={canPrintShiftSlip}
            canViewReports={canViewReports}
            canViewShiftHistory={canViewShiftHistory}
            currencyPrecision={bootstrap.data?.currency_precision}
            onOpenHistory={() => {
              clearCompletion();
              navigateToPosPage("Shift History");
            }}
            onOpenReports={() => {
              clearCompletion();
              navigateToPosPage("Reports");
            }}
            onStartNewShift={() => {
              clearCompletion();
              onOpenShiftGate();
            }}
          />
        </ReadOnlyReportingShell>
      );
    }

    if (activePage === "Reports" && canViewReports) {
      return (
        <ReadOnlyReportingShell
          activePage={activePage}
          user={user}
          posProfile={posProfile}
          canViewReports={canViewReports}
          canViewShiftHistory={canViewShiftHistory}
          onNavigate={navigateToPosPage}
          onOpenShiftGate={onOpenShiftGate}
        >
          <ReportsPage
            bootstrap={bootstrap.data!}
            capabilities={reporting.capabilities}
            capabilitiesLoading={reporting.isLoading}
            capabilitiesError={reporting.error}
            onOpenShiftSlip={(entry) => navigateToShiftSlip(entry)}
          />
        </ReadOnlyReportingShell>
      );
    }

    if (activePage === "Shift History" && canViewShiftHistory) {
      return (
        <ReadOnlyReportingShell
          activePage={activePage}
          user={user}
          posProfile={posProfile}
          canViewReports={canViewReports}
          canViewShiftHistory={canViewShiftHistory}
          onNavigate={navigateToPosPage}
          onOpenShiftGate={onOpenShiftGate}
        >
          <ShiftHistoryPage
            user={user}
            canLookupOtherSlips={reporting.capabilities.can_lookup_other_shift_slips}
            onOpenShiftSlip={(entry) => navigateToShiftSlip(entry)}
          />
        </ReadOnlyReportingShell>
      );
    }

    if (activePage === "Shift Slip" && canViewShiftHistory) {
      return (
        <ReadOnlyReportingShell
          activePage={activePage}
          user={user}
          posProfile={posProfile}
          canViewReports={canViewReports}
          canViewShiftHistory={canViewShiftHistory}
          onNavigate={navigateToPosPage}
          onOpenShiftGate={onOpenShiftGate}
        >
          <ShiftSlipPage
            posClosingEntry={getShiftSlipFromPath(currentPath)}
            canPrint={canPrintShiftSlip}
            currencyPrecision={bootstrap.data?.currency_precision}
            onBack={() => navigateToPosPage("Shift History")}
          />
        </ReadOnlyReportingShell>
      );
    }

    return null;
  };

  return (
    <RestaurantPinProvider
      key={`${bootstrap.data.current_user}:${bootstrap.data.pos_profile}`}
      bootstrap={bootstrap.data}
      requireShift={requireShift}
      kitchenOnly={kitchenOnly}
      renderReadOnlyView={renderReadOnlyView}
      readOnlyGateActions={readOnlyGateActions}
      forceReadOnly={Boolean(activeCompletion)}
    >
      <RestaurantShell
        canTakePayment={requireShift && canTakePayment}
        capabilities={reporting.capabilities}
        capabilitiesLoading={reporting.isLoading}
        capabilitiesError={reporting.error}
      />
    </RestaurantPinProvider>
  );
}

function RestaurantShell({
  canTakePayment,
  capabilities,
  capabilitiesLoading,
  capabilitiesError,
}: {
  canTakePayment: boolean;
  capabilities: ReportingCapabilitiesDTO;
  capabilitiesLoading: boolean;
  capabilitiesError: string | null;
}) {
  const bootstrap = useBootstrapData();
  const pin = useRestaurantPin();
  const setCompletion = useShiftCompletionStore((s) => s.setCompletion);
  const [printerToolbar, setPrinterToolbar] = useState<HTMLDivElement | null>(
    null
  );
  const kitchenSound = useKitchenSound(
    "newKot",
    bootstrap.data?.restaurant?.sound_settings
  );
  const user = bootstrap.data?.current_user;
  const profile = bootstrap.data?.pos_profile;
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
  const canViewReports = !kitchenOnly && capabilities.can_view_any_report;
  const canViewShiftHistory =
    !kitchenOnly && capabilities.can_view_own_shift_history;
  const features = {
    canTakePayment,
    canManageShift,
    kitchenOnly,
    canViewReports,
    canViewShiftHistory,
    allowCustomerManagement:
      bootstrap.data?.allow_customer_management !== false,
    allowCustomerPayments: bootstrap.data?.allow_customer_payments !== false,
    allowCustomerCreation: bootstrap.data?.allow_customer_creation !== false,
  };
  const isAllowedPage = isRestaurantPageAllowed(
    activePage,
    canTakePayment,
    features
  );

  useEffect(() => {
    // Wait for server capabilities before redirecting away from a direct read-only URL.
    if (
      capabilitiesLoading &&
      (activePage === "Reports" ||
        activePage === "Shift History" ||
        activePage === "Shift Slip")
    ) {
      return;
    }
    // Disabled profile features and pages the user can't use return to selling.
    if (!isAllowedPage) replacePosPage(kitchenOnly ? "Kitchen" : "Home");
  }, [activePage, capabilitiesLoading, isAllowedPage, kitchenOnly]);

  const posProfile = bootstrap.data?.pos_profile;

  if (!user || !profile || scope !== draftScope(user, profile))
    return <PosStartupLoading />;

  return (
    <>
      <ConnectivityMonitor />
      <AppShell
        headerActions={
          !kitchenOnly ? (
            <WaiterReadyAlerts
              key={`${user}:${profile}`}
              user={user}
              soundSettings={bootstrap.data?.restaurant?.sound_settings}
            />
          ) : undefined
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
        ) : !isAllowedPage ? null : [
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
            onShiftHistory={
              canViewShiftHistory
                ? () => navigateToPosPage("Shift History")
                : undefined
            }
          />
        ) : activePage === "Reports" && canViewReports && bootstrap.data ? (
          <ReportsPage
            bootstrap={bootstrap.data}
            capabilities={capabilities}
            capabilitiesLoading={capabilitiesLoading}
            capabilitiesError={capabilitiesError}
            onOpenShiftSlip={(entry) => navigateToShiftSlip(entry)}
          />
        ) : activePage === "Shift History" && canViewShiftHistory ? (
          <ShiftHistoryPage
            user={user}
            canLookupOtherSlips={capabilities.can_lookup_other_shift_slips}
            onOpenShiftSlip={(entry) => navigateToShiftSlip(entry)}
          />
        ) : activePage === "Shift Slip" && canViewShiftHistory ? (
          <ShiftSlipPage
            posClosingEntry={getShiftSlipFromPath(currentPath)}
            canPrint={!kitchenOnly && capabilities.can_print_shift_slip}
            currencyPrecision={bootstrap.data?.currency_precision}
            onBack={() => navigateToPosPage("Shift History")}
          />
        ) : activePage === "Close Shift" && canManageShift && posProfile ? (
          <CloseShiftPage
            currency={bootstrap.data?.currency}
            currencyPrecision={bootstrap.data?.currency_precision}
            posProfile={posProfile}
            posMode="Restaurant"
            user={user}
            onBack={() => navigateToPosPage("Floor")}
            onRestaurantShiftClosed={(record) => {
              setCompletion(record);
            }}
            onOpenShiftHistory={
              canViewShiftHistory
                ? () => navigateToPosPage("Shift History")
                : undefined
            }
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
