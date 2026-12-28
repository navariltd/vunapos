import { describe, expect, it } from "vitest";

import { mobileDestinations, bottomNavItems, sidebarFooterItems, sidebarItems } from "../navItems";

const labels = (items: Array<{ label: string }>) =>
  items.map((item) => item.label);

describe("retail navigation", () => {
  it("preserves opt-in stock navigation while keeping it hidden by default", () => {
    expect(labels(sidebarItems({}, "Retail"))).not.toContain("End Transit");
    const stock = bottomNavItems({ allowStockReceiving: true }, "Retail").find(
      (item) => item.label === "End Transit"
    );
    expect(stock?.title).toBe("Stock");
  });
  it("is unchanged by the restaurant cashier flag", () => {
    const expected = [
      "Home",
      "Invoices",
      "Payments",
      "Customers",
      "Close Shift",
    ];
    expect(labels(sidebarItems({}, "Retail"))).toEqual(expected);
    expect(labels(sidebarItems({ canTakePayment: false }, "Retail"))).toEqual(
      expected
    );
    expect(labels(bottomNavItems({ canTakePayment: false }, "Retail"))).toEqual(
      ["Home", "Invoices", "Payments", "Close Shift"]
    );
    expect(sidebarFooterItems({ canTakePayment: true }, "Retail")).toEqual([]);
  });

  it("still hides Payments and Customers when they are disabled", () => {
    expect(
      labels(
        sidebarItems(
          { allowCustomerPayments: false, allowCustomerManagement: false },
          "Retail"
        )
      )
    ).toEqual(["Home", "Invoices", "Close Shift"]);
  });
});

describe("restaurant navigation", () => {
  it("lets a waiter close their own shift without payment rights", () => {
    expect(
      labels(
        sidebarItems(
          { canTakePayment: false, canManageShift: true },
          "Restaurant"
        )
      )
    ).toContain("Close Shift");
  });
  it("shares Sales History, Payments and Customers with retail", () => {
    const expected = [
      "Home",
      "Orders",
      "Kitchen",
      "Invoices",
      "Payments",
      "Customers",
    ];
    expect(
      labels(sidebarItems({ canTakePayment: true }, "Restaurant"))
    ).toEqual([...expected, "Close Shift"]);
    expect(
      labels(sidebarItems({ canTakePayment: false }, "Restaurant"))
    ).toEqual(expected);
    expect(labels(sidebarItems(undefined, "Restaurant"))).toEqual(expected);
  });

  it("keeps only Floor below Collapse, regardless of cashier access", () => {
    expect(
      labels(sidebarFooterItems({ canTakePayment: true }, "Restaurant"))
    ).toEqual(["Floor"]);
    expect(
      labels(sidebarFooterItems({ canTakePayment: false }, "Restaurant"))
    ).toEqual(["Floor"]);
    expect(labels(sidebarFooterItems(undefined, "Restaurant"))).toEqual([
      "Floor",
    ]);
  });

  it("keeps restaurant operations available without duplicating primary destinations", () => {
    const nav = mobileDestinations({canManageShift:true}, "Restaurant");
    expect(labels(nav.primary)).toEqual(["Home","Orders","Kitchen","Close Shift"]);
    expect(labels(nav.secondary)).toEqual(["Invoices","Payments","Customers","Floor","Profile"]);
    expect(labels(mobileDestinations({canManageShift:false}, "Restaurant").primary)).not.toContain("Close Shift");
    expect(mobileDestinations({allowStockReceiving:true}).primary.map(item=>item.title)).toEqual(["Home","Sales","Payments","Stock","Shift"]);
  });

  it("respects profile feature switches without hiding Floor", () => {
    const features = {
      allowCustomerPayments: false,
      allowCustomerManagement: false,
    };
    expect(labels(sidebarItems(features, "Restaurant"))).toEqual([
      "Home",
      "Orders",
      "Kitchen",
      "Invoices",
    ]);
    expect(labels(sidebarFooterItems(features, "Restaurant"))).toEqual([
      "Floor",
    ]);
  });

  it("keeps Orders highlighted on the order screen, which is not a nav item itself", () => {
    const orders = sidebarItems({}, "Restaurant").find(
      (item) => item.label === "Orders"
    );
    expect(orders?.activeFor).toEqual(["Order"]);
    expect(labels(sidebarItems({}, "Restaurant"))).not.toContain("Order");
  });

  it("gives kitchen-only users a focused kitchen/profile navigation", () => {
    expect(labels(sidebarItems({ kitchenOnly: true }, "Restaurant"))).toEqual([
      "Kitchen",
    ]);
    expect(sidebarFooterItems({ kitchenOnly: true }, "Restaurant")).toEqual([]);
    expect(labels(bottomNavItems({ kitchenOnly: true }, "Restaurant"))).toEqual(
      ["Kitchen"]
    );
  });
});
