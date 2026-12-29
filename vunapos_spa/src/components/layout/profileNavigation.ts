import type { BootstrapData } from "../../features/pos/types";

// Do not expose document workspaces from a legacy snapshot until rights are refreshed.
export function profileNavigation(
  data?: BootstrapData | null,
  canReceive = true
) {
  const rights = data?.navigation_access;
  const payments = data?.allow_customer_payments !== false;
  const receive = payments && canReceive && rights?.receive === true;
  const history =
    payments &&
    data?.allow_payment_history !== false &&
    rights?.history === true;
  const reconcile =
    payments &&
    canReceive &&
    data?.allow_payment_reconciliation !== false &&
    rights?.reconcile === true;
  return {
    allowReturnRequests: Boolean(data?.return_requests?.customer || data?.return_requests?.depot),
    receive,
    history,
    reconcile,
    allowCustomerPayments: receive || history || reconcile,
    allowKitchen: rights?.kitchen === true,
    allowSales: rights?.sales === true,
    allowCustomerManagement:
      data?.allow_customer_management !== false && rights?.customers === true,
  };
}
