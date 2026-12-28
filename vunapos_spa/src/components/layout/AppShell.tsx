import type { ReactNode } from "react";
import { getInvoiceFromPath, useNavigationStore } from "../../lib/stores/navigationStore";
import { NavigationMenu } from "./MobileNavigation";

import { Header, type OrderType } from "./Header";
import { BottomNav, Sidebar } from "./Sidebar";
import type { NavFeatureFlags, PosMode } from "./Sidebar";

type AppShellProps = {
  heldCount?: number;
  onOpenHeld?: () => void;
  headerActions?: ReactNode;
  allowOrderTypeChange?: boolean;
  children: ReactNode;
  kitchenPrintWorker?: ReactNode;
  cashier?: string;
  features?: NavFeatureFlags;
  mode?: PosMode;
  onOrderTypeChange?: (orderType: OrderType) => void;
  orderType?: OrderType;
  posProfile?: string;
  warehouse?: string;
  salesperson?: { name: string; displayName: string; token: string } | null;
  salespersonPinEnabled?: boolean;
  salespersonLocked?: boolean;
  onLockSalesperson?: () => void;
};

export function AppShell({
  headerActions,
  heldCount, onOpenHeld,
  allowOrderTypeChange,
  cashier,
  children,
  kitchenPrintWorker,
  features,
  mode = "Retail",
  onOrderTypeChange,
  orderType,
  posProfile,
  warehouse,
  salesperson,
  salespersonPinEnabled,
  salespersonLocked,
  onLockSalesperson,
}: AppShellProps) {
  const path = useNavigationStore(state => state.currentPath);
  const invoiceFocused = !!getInvoiceFromPath(path);
  return (
    <div className={`${mode === "Restaurant" ? "restaurant-theme " : ""}flex h-[100dvh] flex-col overflow-hidden bg-surface text-on-background`}>
      <div className={invoiceFocused ? "hidden lg:block" : undefined}><Header
        heldCount={heldCount} onOpenHeld={onOpenHeld}
        actions={headerActions}
        navigationMenu={<NavigationMenu posProfile={posProfile} features={features} mode={mode} onLock={salespersonPinEnabled && salesperson ? onLockSalesperson : undefined}/>}
        allowOrderTypeChange={allowOrderTypeChange}
        orderType={orderType}
        onOrderTypeChange={onOrderTypeChange}
        salesperson={salesperson}
        salespersonPinEnabled={salespersonPinEnabled}
        salespersonLocked={salespersonLocked}
        onLockSalesperson={onLockSalesperson}
      /></div>
      {kitchenPrintWorker}
      <div className="flex min-h-0 flex-1">
        <Sidebar
          cashier={cashier}
          features={features}
          mode={mode}
          posProfile={posProfile}
          warehouse={warehouse}
        />
        {!invoiceFocused && <BottomNav features={features} mode={mode} />}
        <main className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden bg-surface p-0">
          {children}
        </main>
      </div>
    </div>
  );
}
