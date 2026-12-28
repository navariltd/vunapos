import { resolveNavigation, type NavFeatureFlags } from "../../components/layout/navItems";
import type { POSPage } from "../../lib/stores/navigationStore";

// Short names for the VunaPOS roles, in the order the server sends them.
const ROLE_LABELS: Record<string, string> = {
  "VunaPOS Waiter": "Waiter",
  "VunaPOS Cashier": "Cashier",
  "VunaPOS Restaurant Manager": "Manager",
  "VunaPOS Kitchen User": "Kitchen",
  "VunaPOS Kiosk": "Kiosk",
};

export function restaurantRoleLabel(roles?: string[] | null) {
  const labels = (roles || []).map((role) => ROLE_LABELS[role]).filter(Boolean);
  return labels.length ? labels.join(" · ") : "VunaPOS user";
}

export function isKitchenOnlyUser(roles: string[], canManage = false) {
  return (
    !canManage &&
    roles.includes("VunaPOS Kitchen User") &&
    !roles.some((role) =>
      [
        "VunaPOS Waiter",
        "VunaPOS Cashier",
        "VunaPOS Restaurant Manager",
      ].includes(role)
    )
  );
}

// Waiters, cashiers and managers clear a paid kiosk order's table when its guests leave.
export function canClearTables(roles: string[] = [], canManage = false) {
  return (
    canManage ||
    roles.some((role) =>
      ["VunaPOS Waiter", "VunaPOS Cashier", "VunaPOS Restaurant Manager"].includes(role)
    )
  );
}

export function needsRestaurantShift(roles: string[] = [], canTakePayment = false, canManage = false) {
  // Fail closed for legacy/ordinary POS roles and incomplete cached role data.
  // Only a positively identified kitchen-only operator bypasses the selling gate.
  return canTakePayment || !isKitchenOnlyUser(roles, canManage);
}

// Shared pages remain available in restaurant mode, subject to profile feature
// switches. Waiters and cashiers close their own shifts; document permissions still apply.
export function isRestaurantPageAllowed(
  page: POSPage,
  canTakePayment: boolean,
  features?: NavFeatureFlags
) {
  return resolveNavigation({...features,canTakePayment}, "Restaurant").allows(page);
}
