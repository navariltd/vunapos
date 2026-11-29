import type { ReactNode } from "react";

import { Header, type OrderType, type WorkspaceMode } from "./Header";
import { BottomNav, Sidebar } from "./Sidebar";
import type { NavFeatureFlags, PosMode } from "./Sidebar";

type AppShellProps = {
  headerActions?: ReactNode;
  allowOrderTypeChange?: boolean;
  children: ReactNode;
  kitchenPrintWorker?: ReactNode;
  cashier?: string;
  features?: NavFeatureFlags;
  mode?: PosMode;
  onOrderTypeChange?: (orderType: WorkspaceMode) => void;
  orderType?: WorkspaceMode;
  allowMaterialRequests?: boolean;
  defaultOrderType?: OrderType;
  posProfile?: string;
  warehouse?: string;
  salesperson?: { name: string; displayName: string; token: string } | null;
  salespersonPinEnabled?: boolean;
  salespersonLocked?: boolean;
  onLockSalesperson?: () => void;
};

export function AppShell({
  headerActions,
  allowOrderTypeChange,
  cashier,
  children,
  kitchenPrintWorker,
  features,
  mode = "Retail",
  onOrderTypeChange,
  allowMaterialRequests,
  defaultOrderType,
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
        actions={headerActions}
        allowOrderTypeChange={allowOrderTypeChange}
        orderType={orderType}
        onOrderTypeChange={onOrderTypeChange}
        allowMaterialRequests={allowMaterialRequests}
        defaultOrderType={defaultOrderType}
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
        <main className="min-h-0 min-w-0 flex-1 bg-surface p-0">
          {children}
        </main>
      </div>
      <BottomNav features={features} mode={mode} />
    </div>
  );
}
