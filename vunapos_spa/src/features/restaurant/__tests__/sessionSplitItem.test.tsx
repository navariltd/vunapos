// @vitest-environment jsdom
import { act, type ComponentProps, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useUiFeedbackStore } from "../../pos/stores/uiFeedbackStore";
import { SessionScreen } from "../components/SessionScreen";
import type { CartPanel } from "../../pos/components/CartPanel";
import { addMenuItem, newOrderDraft, setUnsentQty, type OrderDraft } from "../orderDraft";
import { restaurantCart } from "../restaurantCart";
import { newSessionRound } from "../sessionDraft";
import { useOrderDraftStore } from "../stores/orderDraftStore";
import type { RestaurantSessionDTO } from "../types";
import { VunaApiError } from "../../../services/vunaApi";

const mocks = vi.hoisted(() => ({
  session: null as RestaurantSessionDTO | null,
  validate: vi.fn(), call: vi.fn(), accept: vi.fn(), refresh: vi.fn(),
  bootstrap: { currency: "KES", restaurant: { service_types: [{ name: "Takeaway", service_type_name: "Takeaway", requires_table: false }] } },
  menu: { items: [{ item_code: "Burger", item_name: "Burger", uom: "Each", rate: 100 }], modifier_groups: {} },
}));
vi.mock("frappe-react-sdk", () => ({ useFrappePostCall: () => ({ call: mocks.call }) }));
vi.mock("../../../services/vunaApi", async (original) => ({ ...await original<typeof import("../../../services/vunaApi")>(), validateRestaurantCart: mocks.validate }));
vi.mock("../../pos/hooks/useBootstrapData", () => ({ useBootstrapData: () => ({ data: mocks.bootstrap }) }));
vi.mock("../hooks/useFloorPlan", () => ({ useFloorPlan: () => ({ plan: { floors: [] } }) }));
vi.mock("../hooks/useOrderData", () => ({ useMenu: () => ({ menu: mocks.menu, isLoading: false }), useTableStatus: () => ({ data: [] }) }));
vi.mock("../hooks/usePolledData", () => ({ usePolledData: () => ({ data: mocks.session, refresh: mocks.refresh }) }));
vi.mock("../hooks/useRestaurantPricing", () => ({ useRestaurantPricing: (draft: OrderDraft | null) => ({ invoice: draft ? restaurantCart(draft, mocks.menu.items) : null, accept: mocks.accept }) }));
vi.mock("../../pos/components/SellingWorkspace", () => ({ SellingWorkspace: ({ children }: { children: ReactNode }) => <div>{children}</div> }));
vi.mock("../../pos/components/CartPanel", () => ({ CartPanel: ({ presentation, renderItemFooter, onUpdateNote }: ComponentProps<typeof CartPanel>) => <div>{presentation?.invoice?.items.map((row) => <section key={row.row_name} data-line={row.row_name}><span>{row.qty}</span>{renderItemFooter?.(row.row_name)}<button onClick={() => void onUpdateNote(row.row_name, "No onions")}>Note {row.row_name}</button></section>)}</div> }));
vi.mock("../components/KitchenRoutingPicker", () => ({ KitchenRoutingPicker: ({ onConfirm }: { onConfirm: (routing: Record<string, string>) => void }) => <button onClick={() => onConfirm({ Burger: "Kitchen" })}>Use stations</button> }));
vi.mock("../components/SessionBill", () => ({ SessionBill: () => null }));
vi.mock("../components/CancelOrderItems", () => ({ CancelOrderItems: () => null }));
vi.mock("../components/KioskOrderBanner", () => ({ KioskOrderBanner: () => null }));
vi.mock("../components/QrOrderBanner", () => ({ QrOrderBanner: () => null }));

const visit: RestaurantSessionDTO = {
  name: "RS-1", pos_profile: "Counter", restaurant: "Cafe", branch: "Town", company: "Company", service_type: "Takeaway",
  customer: "Guest", customer_name: "Walk-in Guest", waiter: "waiter@example.com", waiter_name: "Jane Wanjiku", guest_count: 2,
  status: "Open", opened_at: "2026-11-22 12:00:00", modified: "now", tables: [{ table: "T-2", table_label: "2", released_at: null }],
  rounds: [{ name: "SO-1", status: "Open", restaurant_session: "RS-1", pos_profile: "Counter", service_type: "Takeaway", table: "T-2", table_label: "2", customer: "Guest", customer_name: "Walk-in Guest", pax: 2, waiter: "waiter@example.com", waiter_name: "Jane Wanjiku", opened_at: "now", order_note: null, invoice_doctype: null, invoice: null, modified: "now", grand_total: 300,
    items: [{ line_id: "tea", item_code: "Tea", item_name: "Masala Tea", qty: 2, uom: "Cup", amount: 300, note: "No sugar", added_by: "waiter@example.com", added_at: "now" }] }],
};

let node: HTMLDivElement;
let root: Root;
const store = () => useOrderDraftStore.getState();
function draft(qty = 6) {
  return setUnsentQty(addMenuItem(newOrderDraft({ pos_profile: "Counter", service_type: "Takeaway", idempotency_key: "round" }), mocks.menu.items[0], () => "burger"), "burger", qty);
}
const buttons = () => Array.from(node.querySelectorAll<HTMLButtonElement>("button"));
const splits = () => buttons().filter((button) => button.textContent === "Split item");
async function click(text: string) {
  const button = buttons().find((row) => row.textContent === text);
  expect(button).toBeDefined();
  await act(async () => button!.click());
}
async function show(sessionName?: string) {
  await act(async () => root.render(<SessionScreen posProfile="Counter" sessionName={sessionName} />));
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  mocks.session = null;
  mocks.menu.modifier_groups = {};
  mocks.validate.mockReset().mockResolvedValue({ invoice: { items: [], totals: {} } });
  sessionStorage.clear();
  useOrderDraftStore.setState({ scope: null, draft: draft(), pendingPlacement: null, storageReadFailed: false, storageError: null, removalGuard: null });
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
});

describe("SessionScreen split item", () => {
  it("shows the action without modifiers and splits six into independent lines without dispatch", async () => {
    await show();
    expect(splits()).toHaveLength(1);
    for (let count = 0; count < 5; count++) await click("Split item");
    expect(splits()).toHaveLength(0);
    expect(store().draft?.unsent.map((row) => row.qty)).toEqual([1, 1, 1, 1, 1, 1]);
    expect(new Set(store().draft?.unsent.map((row) => row.line_id)).size).toBe(6);
    await click("Note burger");
    expect(store().draft?.unsent.map((row) => row.note)).toEqual(["No onions", "", "", "", "", ""]);
    expect(mocks.validate).toHaveBeenCalledTimes(5);
    expect(mocks.call).not.toHaveBeenCalled();
    expect(node.textContent).not.toContain("Choose options");
  });

  it.each([1, 1.5, 0, -1])("hides the action for quantity %s", async (qty) => {
    const current = draft();
    current.unsent[0].qty = qty;
    useOrderDraftStore.setState({ draft: current });
    await show();
    expect(splits()).toHaveLength(0);
  });

  it("blocks synchronous double clicks and disables the preview during slow validation", async () => {
    let resolve!: (value: unknown) => void;
    mocks.validate.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    const original = store().draft;
    await show();
    const button = splits()[0];
    await act(async () => { button.click(); button.click(); });
    expect(mocks.validate).toHaveBeenCalledOnce();
    expect(store().draft).toBe(original);
    expect(node.querySelectorAll("[data-line]")).toHaveLength(2);
    expect(splits()[0].disabled).toBe(true);
    await act(async () => resolve({ invoice: { items: [], totals: {} } }));
    expect(store().draft?.unsent.map((row) => row.qty)).toEqual([5, 1]);
    expect(splits()[0].disabled).toBe(false);
  });

  it("uses the candidate quantity to hide the action after a pending two-to-one split", async () => {
    useOrderDraftStore.setState({ draft: draft(2) });
    let resolve!: (value: unknown) => void;
    mocks.validate.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
    await show();
    await click("Split item");
    expect(node.querySelectorAll("[data-line]")).toHaveLength(2);
    expect(splits()).toHaveLength(0);
    await act(async () => resolve({ invoice: { items: [], totals: {} } }));
  });

  it("retains accepted state after validation fails and permits another split", async () => {
    const original = store().draft;
    mocks.validate.mockRejectedValueOnce(new Error("Stock unavailable"));
    await show();
    await click("Split item");
    expect(store().draft).toBe(original);
    expect(useUiFeedbackStore.getState().toast).toEqual({ type: "error", message: "Stock unavailable" });
    await click("Split item");
    expect(store().draft?.unsent.map((row) => row.qty)).toEqual([5, 1]);
  });

  it("retains the generated ID through kitchen routing retry", async () => {
    mocks.validate.mockRejectedValueOnce(new VunaApiError("Choose a kitchen", "KITCHEN_ROUTING_REQUIRED", undefined, { items: [{ item_code: "Burger", item_group: "Meals", reason: "missing", candidates: [] }], stations: [{ name: "Kitchen", station_name: "Kitchen" }] }));
    await show();
    await click("Split item");
    const first = mocks.validate.mock.calls[0][1].items;
    await click("Use stations");
    expect(mocks.validate.mock.calls[1][1].items).toEqual(first);
    expect(store().draft?.unsent[1].line_id).toBe(first[1].line_id);
    expect(store().draft?.kitchen_routing).toEqual({ Burger: "Kitchen" });
    expect(mocks.call).not.toHaveBeenCalled();
  });
});


it("splits a subsequent unsent round while preserving the placed order", async () => {
  mocks.session = visit;
  const current = setUnsentQty(addMenuItem(newSessionRound(visit, "round-2"), mocks.menu.items[0], () => "burger"), "burger", 2);
  useOrderDraftStore.setState({ draft: current });
  await show(visit.name);
  expect(splits()).toHaveLength(0);
  await click("Continue adding items (1)");
  await click("Split item");
  expect(store().draft?.unsent.map((row) => row.qty)).toEqual([1, 1]);
  expect(store().draft?.restaurant_session).toBe(visit.name);
  expect(visit.rounds[0].items[0].qty).toBe(2);
  expect(mocks.call).not.toHaveBeenCalled();
});

it.each([
  { status: "Settling" as const },
  { kiosk_status: "Awaiting Payment" as const },
  { qr_status: "Pending" as const },
])("disables splitting when the visit becomes restricted: %s", async (restriction) => {
  mocks.session = visit;
  useOrderDraftStore.setState({ draft: { ...draft(), restaurant_session: visit.name } });
  await show(visit.name);
  await click("Continue adding items (1)");
  mocks.session = { ...visit, ...restriction };
  await show(visit.name);
  expect(splits()[0].disabled).toBe(true);
  await click("Split item");
  expect(mocks.validate).not.toHaveBeenCalled();
});

it("hides split controls while placement recovery is pending", async () => {
  useOrderDraftStore.setState({ pendingPlacement: { key: "round", pos_profile: "Counter", session: null, opening: { pos_profile: "Counter", service_type: "Takeaway", idempotency_key: "visit", tables: [], customer: null, guest_count: 0 }, items: [] } });
  await show();
  expect(splits()).toHaveLength(0);
  expect(node.textContent).toContain("Confirm this order's placement");
  expect(mocks.validate).not.toHaveBeenCalled();
});

it("does not accept a split after the draft context changes during validation", async () => {
  let resolve!: (value: unknown) => void;
  mocks.validate.mockReturnValueOnce(new Promise((done) => { resolve = done; }));
  await show();
  await click("Split item");
  const changed = { ...draft(), idempotency_key: "other-round" };
  await act(async () => useOrderDraftStore.setState({ draft: changed }));
  await act(async () => resolve({ invoice: { items: [], totals: {} } }));
  expect(store().draft).toBe(changed);
  expect(mocks.accept).not.toHaveBeenCalled();
  await click("Split item");
  expect(store().draft?.unsent.map((row) => row.qty)).toEqual([5, 1]);
});


it("keeps modifier editing below each independent row without opening it on split", async () => {
  mocks.menu.modifier_groups = { Burger: [{ name: "Extras", label: "Extras", min_selections: 0, max_selections: 1, options: [{ name: "Cheese", label: "Cheese", rate: 20, addon_qty: 1, addon_item: "Cheese", available: true }] }] };
  const current = draft(2);
  current.unsent[0].modifiers = [{ group: "Extras", option: "Cheese", label: "Extras: Cheese", extra_rate: 20 }];
  useOrderDraftStore.setState({ draft: current });
  await show();
  expect(buttons().slice(0, 2).map((button) => button.textContent)).toEqual(["Extras: Cheese · Edit", "Split item"]);
  await click("Split item");
  expect(node.querySelector('[role="dialog"]')).toBeNull();
  const editButtons = buttons().filter((button) => button.textContent === "Extras: Cheese · Edit");
  expect(editButtons).toHaveLength(2);
  await act(async () => editButtons[1].click());
  const selected = node.querySelector<HTMLInputElement>('input[type="checkbox"]')!;
  expect(selected.checked).toBe(true);
  await act(async () => selected.click());
  await click("Confirm choices");
  expect(store().draft?.unsent[0].modifiers).toEqual(current.unsent[0].modifiers);
  expect(store().draft?.unsent[1].modifiers).toEqual([]);
  expect(mocks.call).not.toHaveBeenCalled();
});
