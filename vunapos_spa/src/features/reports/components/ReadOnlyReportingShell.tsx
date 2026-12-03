import type { ReactNode } from "react";
import { BarChart3, History, LogIn } from "lucide-react";

import { LogoutButton } from "../../pos/components/LogoutButton";
import { PrintFeedback } from "../../../components/PrintFeedback";
import { Button } from "../../../components/ui/Button";
import type { POSPage } from "../../../lib/stores/navigationStore";
import { cn } from "../../../lib/cn";

type ReadOnlyReportingShellProps = {
  activePage: POSPage;
  user?: string | null;
  posProfile?: string | null;
  canViewReports: boolean;
  canViewShiftHistory: boolean;
  onNavigate: (page: POSPage) => void;
  onOpenShiftGate: () => void;
  children: ReactNode;
};

/**
 * Isolated read-only shell rendered when no POS shift is open (or post-close).
 * Never mounts selling, payment, cart, floor, order, or kitchen print workers.
 */
export function ReadOnlyReportingShell({
  activePage,
  user,
  posProfile,
  canViewReports,
  canViewShiftHistory,
  onNavigate,
  onOpenShiftGate,
  children,
}: ReadOnlyReportingShellProps) {
  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-surface text-on-background">
      <PrintFeedback />
      <header className="flex flex-wrap items-center justify-between gap-2 border-b border-outline-variant bg-surface-container-low px-4 py-2.5">
        <div className="flex flex-wrap items-center gap-3">
          <div>
            <p className="text-sm font-semibold text-on-surface">
              VunaPOS · Read-Only Reporting
            </p>
            <p className="text-[11px] text-on-surface-variant">
              {user || "Signed in"}
              {posProfile ? ` · ${posProfile}` : ""} · No open shift
            </p>
          </div>

          <nav aria-label="Read-only navigation" className="flex items-center gap-1">
            {canViewReports ? (
              <button
                type="button"
                onClick={() => onNavigate("Reports")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  activePage === "Reports"
                    ? "bg-primary text-on-primary"
                    : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface",
                )}
              >
                <BarChart3 className="size-3.5" />
                Reports
              </button>
            ) : null}
            {canViewShiftHistory ? (
              <button
                type="button"
                onClick={() => onNavigate("Shift History")}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                  activePage === "Shift History" || activePage === "Shift Slip"
                    ? "bg-primary text-on-primary"
                    : "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface",
                )}
              >
                <History className="size-3.5" />
                My Shift History
              </button>
            ) : null}
          </nav>
        </div>

        <div className="flex items-center gap-2">
          <Button size="sm" variant="secondary" onClick={onOpenShiftGate}>
            <LogIn className="mr-1.5 size-3.5" />
            Shift Gate
          </Button>
          <LogoutButton />
        </div>
      </header>
      <main className="min-h-0 min-w-0 flex-1 overflow-hidden">{children}</main>
    </div>
  );
}
