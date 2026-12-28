import { useEffect, useState } from "react";
import {

  PanelLeftClose,
  PanelLeftOpen,
  UserRound,
} from "lucide-react";

import { cn } from "../../lib/cn";
import {
  getPosPagePath,
  navigateToPosPage,
  useNavigationStore,
} from "../../lib/stores/navigationStore";
import {

  isItemActive,
  sidebarFooterItems,
  sidebarItems,
  type NavFeatureFlags,
  type PosMode,
} from "./navItems";

export type { NavFeatureFlags, PosMode } from "./navItems";

const activeLinkClass =
  "bg-[var(--nav-selected)] text-[var(--nav-active)]";
const inactiveLinkClass =
  "text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface";

type SidebarProps = {
  cashier?: string;
  features?: NavFeatureFlags;
  mode?: PosMode;
  posProfile?: string;
  warehouse?: string;
};

export function Sidebar({
  cashier,
  features,
  mode = "Retail",
  posProfile,
  warehouse,
}: SidebarProps) {
  const activePage = useNavigationStore((s) => s.activePage);
  const navItems = sidebarItems(features, mode);
  const footerItems = sidebarFooterItems(features, mode);
  const [isCollapsed, setIsCollapsed] = useState(() => {
    return window.localStorage.getItem("vunapos_sidebar_collapsed") !== "false";
  });

  useEffect(() => {
    window.localStorage.setItem(
      "vunapos_sidebar_collapsed",
      String(isCollapsed)
    );
  }, [isCollapsed]);

  return (
    <aside
      className={cn(
        "workspace-desktop-sidebar min-h-0 shrink-0 flex-col overflow-y-auto overscroll-contain border-r border-outline-variant bg-surface-container-low p-2 transition-[width]",
        isCollapsed ? "w-[72px]" : "w-60"
      )}
    >
      <nav className="shrink-0 space-y-0.5">
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = isItemActive(item, activePage);
          return (
            <a
              key={item.label}
              href={getPosPagePath(item.label)}
              aria-current={isActive ? "page" : undefined}
              title={isCollapsed ? item.title : undefined}
              className={cn(
                "flex h-touch w-full items-center gap-3 rounded-md px-3 text-left text-sm font-medium transition-colors",
                isActive ? activeLinkClass : inactiveLinkClass,
                isCollapsed && "justify-center px-0"
              )}
              onClick={(event) => {
                event.preventDefault();
                navigateToPosPage(item.label);
              }}
            >
              <Icon className="size-4" aria-hidden="true" />
              {isCollapsed ? null : <span>{item.title}</span>}
            </a>
          );
        })}
      </nav>
      <div className="mt-auto shrink-0 space-y-1 border-t border-outline-variant pt-2">
        <button
          type="button"
          className={cn(
            "flex h-touch w-full items-center gap-3 rounded-md px-3 text-sm font-medium text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface",
            isCollapsed && "justify-center px-0"
          )}
          title={isCollapsed ? "Expand sidebar" : "Collapse sidebar"}
          aria-expanded={!isCollapsed}
          onClick={() => setIsCollapsed((current) => !current)}
        >
          {isCollapsed ? (
            <PanelLeftOpen className="size-4" />
          ) : (
            <PanelLeftClose className="size-4" />
          )}
          {isCollapsed ? null : <span>Collapse</span>}
        </button>
        {footerItems.map((item) => {
          const Icon = item.icon;
          return (
            <a
              key={item.label}
              href={getPosPagePath(item.label)}
              aria-current={isItemActive(item, activePage) ? "page" : undefined}
              title={isCollapsed ? item.title : undefined}
              className={cn(
                "flex h-touch w-full items-center gap-3 rounded-md px-3 text-left text-sm font-medium transition-colors",
                isItemActive(item, activePage)
                  ? activeLinkClass
                  : inactiveLinkClass,
                isCollapsed && "justify-center px-0"
              )}
              onClick={(event) => {
                event.preventDefault();
                navigateToPosPage(item.label);
              }}
            >
              <Icon className="size-4" aria-hidden="true" />
              {isCollapsed ? null : <span>{item.title}</span>}
            </a>
          );
        })}
        <a
          href={getPosPagePath("Profile")}
          aria-current={activePage === "Profile" ? "page" : undefined}
          title={isCollapsed ? cashier || "User Profile" : undefined}
          className={cn(
            "flex min-h-touch w-full items-center gap-3 rounded-md px-3 py-2 text-left text-sm transition-colors",
            activePage === "Profile" ? activeLinkClass : inactiveLinkClass,
            isCollapsed && "justify-center px-0"
          )}
          onClick={(event) => {
            event.preventDefault();
            navigateToPosPage("Profile");
          }}
        >
          <span
            className={cn(
              "flex size-7 shrink-0 items-center justify-center rounded-full",
              activePage === "Profile"
                ? "bg-[var(--nav-selected)] text-[var(--nav-active)]"
                : "bg-primary-container text-on-primary-container"
            )}
          >
            <UserRound className="size-4" />
          </span>
          {isCollapsed ? null : (
            <span className="min-w-0">
              <span
                className={cn(
                  "block truncate font-medium",
                  activePage === "Profile" ? "text-inherit" : "text-on-surface"
                )}
              >
                {cashier || "Cashier"}
              </span>
              <span
                className={cn(
                  "block truncate text-xs",
                  activePage === "Profile"
                    ? "text-inherit opacity-80"
                    : "text-on-surface-variant"
                )}
              >
                {posProfile || "No POS Profile"}
                {warehouse ? ` · ${warehouse}` : ""}
              </span>
            </span>
          )}
        </a>
      </div>
    </aside>
  );
}

export { MobilePrimaryNav as BottomNav } from "./MobileNavigation";
