import { CircleUserRound, CirclePause, Lock, Unlock } from "lucide-react";
import { HeaderModeSelector } from "./HeaderModeSelector";
import { useState, type ReactNode } from "react";

import { useThemeSync } from "../../features/pos/hooks/useThemeSync";
import { DEFAULT_POS_LOGO, getPosBranding } from "../../lib/branding";
import { navigateToPosPage } from "../../lib/stores/navigationStore";

export type OrderType = "Sales Invoice" | "Sales Order";

type HeaderProps = {
  heldCount?: number;
  onOpenHeld?: () => void;
  actions?: ReactNode;
  navigationMenu?: ReactNode;
  allowOrderTypeChange?: boolean;
  orderType?: OrderType;
  onOrderTypeChange?: (orderType: OrderType) => void;
  salesperson?: { name: string; displayName: string; token: string } | null;
  salespersonPinEnabled?: boolean;
  salespersonLocked?: boolean;
  onLockSalesperson?: () => void;
};

export function Header({
  actions, navigationMenu,
  heldCount = 0, onOpenHeld,
  allowOrderTypeChange = true,
  orderType,
  onOrderTypeChange,
  salesperson,
  salespersonPinEnabled,
  salespersonLocked,
  onLockSalesperson,
}: HeaderProps) {
  useThemeSync();
  const branding = getPosBranding();
  const [logoSrc, setLogoSrc] = useState(branding.logo);
  const orderTypes: OrderType[] = allowOrderTypeChange
    ? ["Sales Invoice", "Sales Order"]
    : orderType
    ? [orderType]
    : [];

  return (
    <header className="sticky top-0 z-40 h-12 shrink-0 border-b border-outline-variant bg-surface px-2 sm:px-3">
      <div className="flex h-full items-center justify-between gap-3">
        <div className="flex shrink-0 items-center gap-2">
          {navigationMenu}
          <a
            href="/desk"
            className="hidden cursor-pointer items-center rounded-md p-1 hover:bg-surface-container-low focus-visible:outline-2 focus-visible:outline-primary sm:flex"
            aria-label="Go to Desk"
            title="Go to Desk"
          >
            <img
              src={logoSrc}
              alt={branding.title}
              onError={() => {
                if (logoSrc !== DEFAULT_POS_LOGO) {
                  setLogoSrc(DEFAULT_POS_LOGO);
                }
              }}
              className="size-8 rounded-md object-contain sm:size-9"
            />
          </a>
        </div>
        <div className="flex min-w-0 items-center gap-2">
          {actions}
          {salespersonPinEnabled ? (
            <div className="hidden items-center gap-2 rounded-md bg-surface-container-low px-2 py-1 text-xs sm:flex">
              <span className="text-on-surface-variant">Sales Person</span>
              <span className="max-w-32 truncate font-medium text-on-surface">
                {salesperson?.displayName || "Locked"}
              </span>
              {salesperson && onLockSalesperson ? (
                <button
                  type="button"
                  className="rounded p-1 text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface"
                  onClick={onLockSalesperson}
                  aria-label="Lock salesperson session"
                  title="Lock salesperson session"
                >
                  {salespersonLocked ? (
                    <Unlock className="size-4" />
                  ) : (
                    <Lock className="size-4" />
                  )}
                </button>
              ) : null}
            </div>
          ) : null}
          {onOpenHeld ? (
            <button type="button" onClick={onOpenHeld} aria-label={`Held invoices: ${heldCount >= 20 ? "20 or more" : heldCount}`} title="Held invoices"
              className="flex h-11 shrink-0 cursor-pointer items-center gap-2 rounded-md border border-outline-variant px-2 text-sm font-medium text-on-surface hover:bg-surface-container-low focus-visible:outline-2 focus-visible:outline-primary sm:px-3">
              <CirclePause className="size-4" aria-hidden="true" />
              <span className="hidden sm:inline">Held</span>
              <span className="rounded-full bg-surface-container px-1.5 text-xs tabular-nums">{heldCount >= 20 ? "20+" : heldCount}</span>
            </button>
          ) : null}
          {orderType && onOrderTypeChange ? (
            <HeaderModeSelector label="Order type" value={orderType}
              options={orderTypes.map(type => ({ value: type, label: type === "Sales Invoice" ? "Invoice" : "Order" }))}
              onChange={value => onOrderTypeChange(value as OrderType)} />
          ) : null}
          <span id="workspace-header-mode" className="empty:hidden" />
          <button
            type="button"
            className="flex size-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-on-surface-variant hover:bg-surface-container-low hover:text-on-surface focus-visible:outline-2 focus-visible:outline-primary"
            onClick={() => navigateToPosPage("Profile")}
            aria-label="Open user profile"
            title="User profile"
          >
            <CircleUserRound className="size-6" />
          </button>
        </div>
      </div>
    </header>
  );
}
