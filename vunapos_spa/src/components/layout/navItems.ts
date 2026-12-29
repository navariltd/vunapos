import {
  Clock,
  Package,
  Undo2,
  Wallet,
  ClipboardList,
  ChefHat,
  Home,
  ReceiptText,
  UserRound,
  Users,
  UtensilsCrossed,
} from "lucide-react";

import type { POSPage } from "../../lib/stores/navigationStore";

export type PosMode = "Retail" | "Restaurant";

export type NavItem = {
  label: POSPage;
  title: string;
  icon: typeof Home;
  modes: PosMode[];
  primary?: Partial<Record<PosMode, number>>;
  desktop?: "footer" | "account";
  mobile?: Partial<Pick<NavItem, "title" | "icon">>;
  permitted?: (features: NavFeatureFlags, mode: PosMode) => boolean;
  // Pages that keep this item highlighted, e.g. the floor editor under Floor.
  activeFor?: POSPage[];
};

export type NavFeatureFlags = {
  allowCustomerManagement?: boolean;
  allowCustomerPayments?: boolean;
  allowStockReceiving?: boolean;
  allowReturnRequests?: boolean;
  // Shift ownership is separate from permission to receive payment.
  canTakePayment?: boolean;
  canManageShift?: boolean;
  kitchenOnly?: boolean;
  canManageRestaurant?: boolean;
  allowKitchen?: boolean;
  allowSales?: boolean;
};

const items: NavItem[] = [
  {
    label: "Home",
    title: "Home",
    icon: Home,
    primary: { Retail: 1, Restaurant: 1 },
    modes: ["Retail", "Restaurant"],
  },
  {
    label: "Floor",
    title: "Floor",
    icon: UtensilsCrossed,
    desktop: "footer",
    modes: ["Restaurant"],
    activeFor: ["Floor Editor", "QR Codes"],
  },
  // The order screen is not a nav item; Orders stays highlighted while it is open.
  {
    label: "Orders",
    title: "Open Orders",
    icon: ClipboardList,
    primary: { Restaurant: 2 },
    modes: ["Restaurant"],
    activeFor: ["Order"],
  },
  {
    label: "Kitchen",
    permitted: (f) => f.allowKitchen !== false,
    title: "Kitchen",
    icon: ChefHat,
    primary: { Restaurant: 3 },
    modes: ["Restaurant"],
  },
  {
    label: "Invoices",
    title: "Sales History",
    icon: ReceiptText,
    primary: { Retail: 2 },
    mobile: { title: "Sales" },
    permitted: (f) => f.allowSales !== false,
    modes: ["Retail", "Restaurant"],
  },
  {
    label: "Payments",
    title: "Payments",
    icon: Wallet,
    primary: { Retail: 3 },
    mobile: { icon: Wallet },
    permitted: (f) => f.allowCustomerPayments !== false,
    modes: ["Retail", "Restaurant"],
  },
  {
    label: "Customers",
    title: "Customers",
    icon: Users,
    permitted: (f) => f.allowCustomerManagement !== false,
    modes: ["Retail", "Restaurant"],
  },
  {
    label: "End Transit",
    title: "Stock",
    icon: Package,
    primary: { Retail: 4 },
    mobile: { icon: Package },
    permitted: (f) => f.allowStockReceiving === true,
    modes: ["Retail", "Restaurant"],
  },
  {
    label: "Return Requests", title: "Return Requests", icon: Undo2,
    modes: ["Retail", "Restaurant"], permitted: (f) => f.allowReturnRequests === true,
  },
  {
    label: "Close Shift",
    title: "Close Shift",
    icon: Clock,
    primary: { Retail: 5, Restaurant: 4 },
    mobile: { icon: Clock, title: "Shift" },
    permitted: (f, mode) =>
      mode === "Retail" || Boolean(f.canManageShift ?? f.canTakePayment),
    modes: ["Retail", "Restaurant"],
  },
  {
    label: "Profile",
    title: "User profile",
    icon: UserRound,
    desktop: "account",
    modes: ["Retail", "Restaurant"],
  },
];

export function isItemActive(item: NavItem, activePage: POSPage) {
  return (
    item.label === activePage || Boolean(item.activeFor?.includes(activePage))
  );
}

export function resolveNavigation(
  features: NavFeatureFlags = {},
  mode: PosMode = "Retail"
) {
  const allowed = items.filter(
    (item) =>
      item.modes.includes(mode) &&
      (!features.kitchenOnly ||
        mode !== "Restaurant" ||
        item.label === "Kitchen" ||
        item.label === "Profile") &&
      (!item.permitted || item.permitted(features, mode))
  );
  const mobile = allowed.map((item) => ({ ...item, ...item.mobile }));
  const primary = mobile
    .filter((item) => item.primary?.[mode])
    .sort((a, b) => a.primary![mode]! - b.primary![mode]!)
    .slice(0, 5);
  return {
    sidebar: allowed.filter((item) => !item.desktop),
    footer: allowed.filter((item) => item.desktop === "footer"),
    primary,
    secondary: [
      ...mobile.filter((item) => !item.desktop),
      ...mobile.filter((item) => item.desktop),
    ].filter((item) => !primary.includes(item)),
    allows: (page: POSPage) =>
      ((page !== "QR Codes" && page !== "Floor Editor") ||
        features.canManageRestaurant === true) &&
      allowed.some((item) => isItemActive(item, page)),
    fallback: primary[0]?.label ?? "Profile",
  };
}
export const sidebarItems = (f?: NavFeatureFlags, m?: PosMode) =>
  resolveNavigation(f, m).sidebar;
export const sidebarFooterItems = (f?: NavFeatureFlags, m?: PosMode) =>
  resolveNavigation(f, m).footer;
export const mobileDestinations = resolveNavigation;
export const bottomNavItems = (f?: NavFeatureFlags, m?: PosMode) =>
  resolveNavigation(f, m).primary;
