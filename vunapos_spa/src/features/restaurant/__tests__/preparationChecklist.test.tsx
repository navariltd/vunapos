// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { KitchenTicketCard } from "../components/KitchenPage";
import { useOrderDraftStore } from "../stores/orderDraftStore";
import type { KitchenTicketDTO } from "../types";

const call = vi.hoisted(() => vi.fn());
vi.mock("frappe-react-sdk", () => ({ useFrappePostCall: () => ({ call }) }));

it("posts only the tapped dish's remaining quantity and crosses it out after server confirmation", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  useOrderDraftStore.setState({scope: "demo"});
  const host = document.createElement("div");
  const root = createRoot(host);
  const line = { line_id: "tea", item_code: "TEA", item_name: "Tea", qty: 3, ready_qty: 1, uom: "Cup", stock_qty: 3, stock_uom: "Cup", modifiers: [], temporary_routing: false, available_quantities: {Ready: 2} };
  const ticket: KitchenTicketDTO = {name: "KOT-1", status: "Preparing", modified: "v1", sales_order: "SO-1", restaurant_session: "RS-1", kitchen_station: "K", station_label: "Kitchen", sent_at: "2026-12-09T12:00:00Z", sent_by: "waiter", available_actions: ["Ready"], items: [line, {...line, line_id: "cake", item_name: "Cake"}]};
  const render = (modified: string) => act(() => root.render(<KitchenTicketCard ticket={{...ticket, modified}} now={new Date()} onOpen={() => {}} onChanged={() => {}} />));
  const checks = () => host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]');
  try {
    render("v1");
    let confirm!: (value: unknown) => void;
    call.mockImplementationOnce(() => new Promise((resolve) => { confirm = resolve; }));
    act(() => checks()[0].click());
    expect(checks()[0].checked).toBe(false);
    expect(checks()[1].disabled).toBe(true);
    await act(async () => confirm({message: {ok: true, data: {...ticket, modified: "v2", items: [{...line, ready_qty:3, available_quantities:{}}, ticket.items[1]]}}}));
    expect(checks()[0].checked).toBe(true);
    expect(checks()[0].disabled).toBe(true);
    expect(checks()[1].disabled).toBe(false);
    expect(call).toHaveBeenCalledTimes(1);
    expect(call.mock.calls[0][0]).toMatchObject({action: "Ready", expected_modified: "v1", quantities: {tea: 2}});
  } finally {
    act(() => root.unmount());
    sessionStorage.clear();
    useOrderDraftStore.setState({scope: null});
    vi.unstubAllGlobals();
  }
});
