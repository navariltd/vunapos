// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useItemSearch } from "../useItemSearch";

const { call, remote } = vi.hoisted(() => ({ call: vi.fn(), remote: vi.fn() }));
vi.mock("frappe-react-sdk", () => ({ useFrappePostCall: () => ({ call }) }));
vi.mock("../../../../services/vunaApi", () => ({ searchItems: remote }));
vi.mock("../../../../lib/repositories/profileRepository", () => ({
  profileRepository: { getActive: async () => ({ name: "Till", hide_unavailable_items: true }) },
}));
vi.mock("../../../../lib/repositories/itemRepository", () => ({
  itemRepository: {
    count: async () => 500,
    search: async () => [
      { item_code: "A", item_name: "Milk A", actual_qty: 4, rate: 20 },
      { item_code: "B", item_name: "Milk B", actual_qty: 3, rate: 20 },
    ],
  },
}));

it("keeps the current customer's server price and does not resurrect an unavailable match", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  remote.mockResolvedValue([
    { item_code: "A", item_name: "Milk A", actual_qty: 2, rate: 15 },
    { item_code: "B", item_name: "Milk B", actual_qty: 0, rate: 15 },
  ]);
  function Probe() {
    const { items } = useItemSearch("Milk", "Wholesale", false, "Buyer");
    return <>{items.map((item) => item.item_code + ":" + item.rate).join(",")}</>;
  }
  const host = document.createElement("div");
  const testRoot = createRoot(host);
  try {
    await act(async () => testRoot.render(<Probe />));
    expect(remote).toHaveBeenCalledWith(call, expect.objectContaining({ customer: "Buyer", price_list: "Wholesale" }));
    expect(host.textContent).toBe("A:15");
  } finally {
    await act(async () => testRoot.unmount());
    vi.unstubAllGlobals();
  }
});
