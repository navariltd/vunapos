// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ReturnRequests } from "../ReturnRequests";
vi.mock("../ReturnItemSelector", () => ({
  ReturnItemSelector: ({
    items,
    quantities,
    onCancel,
    onConfirm,
  }: {
    items: { requested_return_qty: number; uom: string }[];
    quantities: string[];
    onCancel: () => void;
    onConfirm: (qty: string[], serials: string[]) => void;
  }) => (
    <div>
      {items.map((item, i) => (
        <p key={i}>
          Available {item.requested_return_qty} {item.uom} · Selected{" "}
          {quantities[i]}
        </p>
      ))}
      <button onClick={onCancel}>Cancel selection</button>
      <button
        onClick={() =>
          onConfirm(
            items.map(() => "1"),
            items.map(() => ""),
          )
        }
      >
        Confirm items
      </button>
    </div>
  ),
}));

const state = vi.hoisted(() => ({
  enabled: false,
  rows: [] as { name: string; status: string }[],
  call: vi.fn(),
  mutate: vi.fn(),
}));
vi.mock("frappe-react-sdk", () => ({
  useFrappeGetCall: (method: string) => ({
    data: {
      message: {
        ok: true,
        data: method.endsWith("capabilities")
          ? { customer: state.enabled, depot: state.enabled }
          : method.endsWith("for_source")
            ? state.rows
            : [],
      },
    },
    mutate: state.mutate,
    isLoading: false,
  }),
  useFrappePostCall: (method: string) => ({
    call: (params: unknown) => state.call(method, params),
  }),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
let root: ReturnType<typeof createRoot> | undefined;
let host: HTMLDivElement;
async function mount(online = true) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <ReturnRequests
        posProfile="Till"
        context="Customer"
        sourceDoctype="Sales Invoice"
        sourceName="Invoice"
        online={online}
      />,
    ),
  );
}
async function click(text: string) {
  const button = [...host.querySelectorAll("button")].find(
    (button) => button.textContent === text,
  );
  expect(button).toBeTruthy();
  await act(async () => button!.click());
}
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
  state.enabled = false;
  state.rows = [];
  state.call.mockReset();
});

it("creates a mapped stock draft separately from request or stock submission", async () => {
  state.enabled = true;
  state.rows = [{ name: "RET", status: "Approved" }];
  const record = { name: "RET", modified: "rev", status: "Approved", docstatus: 1, items: [], sources: [], actions: [], can_create_stock_entry: true };
  state.call.mockImplementation(async (method: string) => ({message: {ok:true, data: method.endsWith("create_stock_entry") ? {...record,can_create_stock_entry:false,stock_entries:[{name:"STE-1",docstatus:0,can_open:true}]} : record}}));
  await mount();
  await click("RETApproved");
  await click("Create material transfer");
  expect(state.call.mock.calls.map(row => row[0])).toEqual(["vunapos.api.return_requests.details", "vunapos.api.return_requests.create_stock_entry"]);
  expect(state.call.mock.calls[1][1]).toEqual({pos_profile:"Till",name:"RET",modified:"rev"});
  expect(window.history.state).toMatchObject({editStockEntry:"STE-1"});
  expect(host.textContent).not.toContain("Create material transfer");
});

it("keeps multiple mapped drafts available for explicit selection", async () => {
  state.enabled=true;state.rows=[{name:"RET",status:"Approved"}];
  const record={name:"RET",modified:"rev",status:"Approved",docstatus:1,items:[],sources:[],actions:[],can_create_stock_entry:true};
  state.call.mockImplementation(async(method:string)=>({message:{ok:true,data:method.endsWith("create_stock_entry")
    ? {...record,can_create_stock_entry:false,stock_entries:[{name:"STE-A",docstatus:0,can_open:true},{name:"STE-B",docstatus:0,can_open:true}]} : record}}));
  await mount();await click("RETApproved");await click("Create material transfer");
  expect(host.textContent).toContain("STE-A");expect(host.textContent).toContain("STE-B");
});

it("does not expose a request action when the server capability is disabled", async () => {
  await mount();
  expect(host.textContent).toBe("");
});
it("disables creation offline", async () => {
  state.enabled = true;
  await mount(false);
  expect(host.querySelector("button")?.disabled).toBe(true);
});
it("loads authoritative items and never saves when required fields are missing", async () => {
  state.enabled = true;
  state.call.mockResolvedValue({
    message: {
      ok: true,
      data: {
        items: [
          {
            source_item: "Row",
            item_name: "Milk",
            requested_return_qty: 3,
            uom: "Carton",
          },
        ],
        sources: [],
      },
    },
  });
  await mount();
  await click("Request return");
  expect(host.textContent).toContain("Available 3 Carton");
  expect(host.textContent).not.toContain("Save");
  await click("Cancel selection");
  await click("Save");
  expect(host.textContent).toContain("Select items, enter a reason");
  expect(state.call.mock.calls.map((row) => row[0])).toEqual([
    "vunapos.api.return_requests.preview",
  ]);
});
it("keeps transport validation errors visible", async () => {
  state.enabled = true;
  state.call.mockRejectedValue(new Error("No eligible source items"));
  await mount();
  await click("Request return");
  expect(host.textContent).toContain("No eligible source items");
});

it("edits using live availability while preserving reasons and the concurrency token", async () => {
  state.enabled = true;
  state.rows = [{ name: "RET-1", status: "Draft" }];
  const item = {
    source_document_type: "Sales Invoice",
    source_document: "Invoice",
    source_item: "ROW-1",
    item_name: "Milk",
    requested_return_qty: 2,
    uom: "Carton",
    return_reason_notes: "Damaged seal",
  };
  const record = {
    name: "RET-1",
    status: "Draft",
    modified: "revision-1",
    docstatus: 0,
    items: [item],
    sources: [],
    return_warehouse: "Returns",
    delivery_method: "Customer delivery",
    can_edit: true,
    can_submit: false,
    actions: [],
  };
  state.call.mockImplementation(async (method: string) => ({
    message: {
      ok: true,
      data: method.endsWith("preview")
        ? { items: [{ ...item, requested_return_qty: 5 }], sources: [] }
        : record,
    },
  }));
  await mount();
  await click("RET-1Draft");
  await click("Edit draft");
  expect(host.textContent).toContain("Damaged seal");
  await click("Edit items");
  expect(host.textContent).toContain("Available 5 Carton · Selected 2");
  await click("Cancel selection");
  await click("Save");
  const saved = state.call.mock.calls.find((row) =>
    row[0].endsWith("save"),
  )?.[1];
  expect(saved).toMatchObject({
    name: "RET-1",
    modified: "revision-1",
    items: [expect.objectContaining({ qty: 2, reason: "Damaged seal" })],
  });
  expect(saved).not.toHaveProperty("idempotency_key");
});

it("does not expose an editable form when live preview fails", async () => {
  state.enabled = true;
  state.rows = [{ name: "RET-1", status: "Draft" }];
  state.call.mockImplementation(async (method: string) => {
    if (method.endsWith("preview"))
      throw new Error("Request is no longer editable");
    return {
      message: {
        ok: true,
        data: {
          name: "RET-1",
          status: "Draft",
          items: [],
          sources: [],
          can_edit: true,
          actions: [],
        },
      },
    };
  });
  await mount();
  await click("RET-1Draft");
  await click("Edit draft");
  expect(host.textContent).toContain("Request is no longer editable");
  expect(
    [...host.querySelectorAll("button")].some(
      (button) => button.textContent === "Save",
    ),
  ).toBe(false);
});
