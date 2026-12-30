// @vitest-environment jsdom
import { act, type ComponentProps } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { ReturnItemSelector } from "../ReturnItemSelector";
import { returnSelectionIssue } from "../selection";
import type { StockItemWorkspace } from "../../stock/StockItemWorkspace";
import type { Item } from "../ReturnRequests";
import { useUiFeedbackStore } from "../../pos/stores/uiFeedbackStore";
vi.mock("../../stock/StockItemWorkspace", () => ({
  StockItemWorkspace: ({
    items,
    children,
    onAdd,
    onConfirm,
    onCancel,
    error,
  }: ComponentProps<typeof StockItemWorkspace>) => (
    <div>
      {items.map((item) => (
        <button
          key={item.catalogue_key}
          aria-label={`Add ${item.catalogue_key}`}
          onClick={() => onAdd(item)}
        >
          {item.item_name}
        </button>
      ))}
      {children}
      <p>{error}</p>
      <button onClick={onConfirm}>Confirm items</button>
      <button onClick={onCancel}>Cancel</button>
    </div>
  ),
}));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const item: Item = {
  source_document_type: "Sales Invoice",
  source_document: "INV-1",
  source_item: "R1",
  item_code: "MILK",
  item_name: "Milk",
  requested_return_qty: 2,
  uom: "Carton",
  batch_no: "B1",
};
let root: ReturnType<typeof createRoot> | undefined, host: HTMLDivElement;
async function mount(
  items: Item[],
  qty: string[],
  confirm = vi.fn(),
  cancel = vi.fn(),
) {
  host = document.createElement("div");
  document.body.append(host);
  root = createRoot(host);
  await act(async () =>
    root!.render(
      <ReturnItemSelector
        items={items}
        quantities={qty}
        serialNumbers={items.map(() => "")}
        source="INV-1"
        disabled={false}
        onConfirm={confirm}
        onCancel={cancel}
      />,
    ),
  );
  return { confirm, cancel };
}
async function click(label: string) {
  const button = [...host.querySelectorAll("button")].find(
    (b) => b.getAttribute("aria-label") === label || b.textContent === label,
  );
  expect(button).toBeTruthy();
  await act(async () => button!.click());
}
afterEach(async () => {
  await act(async () => root?.unmount());
  host?.remove();
  root = undefined;
});

it("keeps source lines and batches separate and commits only on Confirm", async () => {
  const initial = ["0", "0"];
  const { confirm } = await mount(
    [item, { ...item, source_item: "R2", batch_no: "B2" }],
    initial,
  );
  await click("Add 1");
  expect(confirm).not.toHaveBeenCalled();
  expect(initial).toEqual(["0", "0"]);
  await click("Confirm items");
  expect(confirm).toHaveBeenCalledWith(["0", "1"], ["", ""]);
});
it("rejects quantities above the source limit instead of committing invalid values", async () => {
  const { confirm } = await mount([item], ["2"]);
  await click("Increase Milk");
  await click("Confirm items");
  expect(confirm).toHaveBeenCalledWith(["2"], [""]);
  expect(useUiFeedbackStore.getState().toast).toMatchObject({
    type: "error",
    message: expect.stringContaining("Only 2 Carton"),
  });
});
it("cancels without changing confirmed items", async () => {
  const initial = ["1"],
    { confirm, cancel } = await mount([item], initial);
  await click("Increase Milk");
  await click("Cancel");
  expect(initial).toEqual(["1"]);
  expect(cancel).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
});
it("requires selected serials to match the quantity in stock units", () => {
  const serialItem = { ...item, serial_no: "S1\nS2", conversion_factor: 2 };
  expect(returnSelectionIssue([serialItem], ["1"], ["S1"])).toContain(
    "serial numbers",
  );
  expect(returnSelectionIssue([serialItem], ["1"], ["S1\nS2"])).toBe("");
  expect(returnSelectionIssue([serialItem], ["1"], ["S1\nS1"])).toContain(
    "serial numbers",
  );
});
