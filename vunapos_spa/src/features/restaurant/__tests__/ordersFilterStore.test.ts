import { beforeEach, describe, expect, it } from "vitest";
import { useOrdersFilterStore } from "../stores/ordersFilterStore";

describe("Open Orders navigation context", () => {
  beforeEach(() => useOrdersFilterStore.getState().clearFilters());

  it("retains the search, combined filters and list offset while viewing an order", () => {
    useOrdersFilterStore.getState().setFilter({ query: "Amina", mine: true, floor: "Main Hall", serviceType: "Dine In" });
    useOrdersFilterStore.getState().setScrollTop(320);
    expect(useOrdersFilterStore.getState().scrollTop).toBe(320);
    expect(useOrdersFilterStore.getState().filter).toMatchObject({query:"Amina",mine:true,floor:"Main Hall",serviceType:"Dine In"});
  });

  it("starts at the top for a new search and preserves sorting when clearing", () => {
    useOrdersFilterStore.getState().setScrollTop(320);
    useOrdersFilterStore.getState().setFilter({query:"new",sort:"newest"});
    expect(useOrdersFilterStore.getState().scrollTop).toBe(0);
    useOrdersFilterStore.getState().clearFilters();
    expect(useOrdersFilterStore.getState().filter).toMatchObject({query:"",sort:"newest"});
  });
});
