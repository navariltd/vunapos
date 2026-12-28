import { beforeEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { OrderScreen } from "../components/OrderScreen";
import { withServerOrder } from "../orderDraft";
import { useOrderDraftStore } from "../stores/orderDraftStore";
import type { RestaurantOrderDTO } from "../types";

vi.mock("../../../lib/stores/navigationStore", async (original) => ({
  ...await original<typeof import("../../../lib/stores/navigationStore")>(),
  useNavigationStore: (select: (state: {currentPath:string}) => unknown) => select({currentPath:"/vunapos/order/SO-1"}),
}));
vi.mock("../../pos/hooks/useBootstrapData", () => ({useBootstrapData:()=>({data:{currency:"KES"}})}));
vi.mock("../hooks/useOrderData", () => ({useMenu:()=>({menu:{items:[]},reload:vi.fn()})}));
vi.mock("../hooks/useOrderActions", () => ({useOrderActions:()=>({save:vi.fn(),load:vi.fn(),preview:vi.fn(),saving:false,error:null,clearError:vi.fn()})}));
vi.mock("../hooks/useStartOrder", () => ({useStartOrder:()=>vi.fn()}));
vi.mock("../hooks/useUnsavedChangesGuard", () => ({useUnsavedChangesGuard:()=>({})}));
vi.mock("../components/MenuPanel", () => ({MenuPanel:()=> <div>Product catalogue</div>}));
vi.mock("../components/OrderPanel", () => ({OrderPanel:()=> <div>Saved order items</div>}));
vi.mock("../components/ServiceTypePicker", () => ({ServiceTypePicker:()=>null}));
vi.mock("../components/BillPreviewDialog", () => ({BillPreviewDialog:()=>null}));
vi.mock("../stores/orderDraftStore", async (original) => {
  const actual = await original<typeof import("../stores/orderDraftStore")>();
  return {...actual,useOrderDraftStore:Object.assign(
    (select: (state: ReturnType<typeof actual.useOrderDraftStore.getState>) => unknown)=>select(actual.useOrderDraftStore.getState()),
    actual.useOrderDraftStore)};
});

const order = {
  name:"SO-1",pos_profile:"Counter",service_type:"Takeaway",status:"Open",
  table:null,table_label:null,customer:"Guest",customer_name:"Guest",pax:0,
  waiter:"Jane",waiter_name:"Jane",opened_at:"2026-12-17 12:00:00",
  modified:"2026-12-17 12:00:00",order_note:null,invoice:null,invoice_doctype:null,
  items:[],
} satisfies RestaurantOrderDTO;

describe("older saved order entry", () => {
  beforeEach(() => useOrderDraftStore.setState({draft:withServerOrder(null,order)}));
  it("shows saved items first on every width and requires Add items to expose the catalogue", () => {
    const html=renderToStaticMarkup(<OrderScreen posProfile="Counter" />);
    expect(html).toContain("Placed orders");
    expect(html).toContain("Saved order items");
    expect(html).toContain("Add items");
    expect(html).not.toContain("Product catalogue");
    expect(html).not.toContain('role="tablist"');
  });
  it("does not offer additions for a cancelled order", () => {
    useOrderDraftStore.setState({draft:withServerOrder(null,{...order,status:"Cancelled"})});
    const html=renderToStaticMarkup(<OrderScreen posProfile="Counter" />);
    expect(html).toContain("Saved order items");
    expect(html).not.toContain("Add items");
    expect(html).not.toContain("Product catalogue");
  });
});
