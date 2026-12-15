import { expect, it } from "vitest";
import { profileNavigation } from "../profileNavigation";
import { resolveNavigation } from "../navItems";
import type { BootstrapData } from "../../../features/pos/types";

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
