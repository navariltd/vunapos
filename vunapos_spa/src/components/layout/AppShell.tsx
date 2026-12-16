import type { ReactNode } from "react";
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
  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-surface text-on-background">
      <Header
        heldCount={heldCount} onOpenHeld={onOpenHeld}
        actions={headerActions}
        navigationMenu={<NavigationMenu features={features} mode={mode} onLock={salespersonPinEnabled && salesperson ? onLockSalesperson : undefined}/>}
        allowOrderTypeChange={allowOrderTypeChange}
        orderType={orderType}
        onOrderTypeChange={onOrderTypeChange}
        salesperson={salesperson}
        salespersonPinEnabled={salespersonPinEnabled}
        salespersonLocked={salespersonLocked}
        onLockSalesperson={onLockSalesperson}
      />
      {kitchenPrintWorker}
      <div className="flex min-h-0 flex-1">
        <Sidebar
          cashier={cashier}
          features={features}
          mode={mode}
          posProfile={posProfile}
          warehouse={warehouse}
        />
        <BottomNav features={features} mode={mode} />
        <main className="min-h-0 min-w-0 flex-1 bg-surface p-0">
          {children}
        </main>
      </div>
    </div>
  );
}
