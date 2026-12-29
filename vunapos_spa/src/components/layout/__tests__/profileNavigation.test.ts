import { expect, it } from "vitest";
import { profileNavigation } from "../profileNavigation";
import { resolveNavigation } from "../navItems";
import type { BootstrapData } from "../../../features/pos/types";

it("gives permitted returns their own navigation destination without stock access", () => {
  expect(resolveNavigation(profileNavigation()).allows("Return Requests")).toBe(false);
  const flags=profileNavigation({return_requests:{customer:true,depot:false}} as BootstrapData);
  for(const mode of ["Retail","Restaurant"] as const){
    const nav=resolveNavigation({...flags,allowStockReceiving:false},mode);
    expect(nav.allows("Return Requests")).toBe(true);
    expect(nav.allows("End Transit")).toBe(false);
    expect(nav.sidebar.some(item=>item.label==="Return Requests")).toBe(true);
  }
});

it("denies document routes without verified rights and honors profile restrictions", () => {
  const rights = {
    sales: true,
    customers: true,
    receive: false,
    history: true,
    reconcile: false,
  };
  const profile = { navigation_access: rights } as BootstrapData;
  expect(resolveNavigation(profileNavigation()).allows("Invoices")).toBe(false);
  expect(resolveNavigation(profileNavigation(profile)).allows("Payments")).toBe(
    true
  );
  const nav = resolveNavigation(
    profileNavigation({
      ...profile,
      allow_customer_management: false,
      allow_payment_history: false,
    })
  );
  expect(nav.allows("Payments")).toBe(false);
  expect(nav.allows("Customers")).toBe(false);
  expect(nav.allows("Invoices")).toBe(true);
});
