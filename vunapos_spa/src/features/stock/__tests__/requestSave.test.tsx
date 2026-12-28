// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { RequestPage } from "../RequestPage";

const { load, save, held, navigate } = vi.hoisted(() => ({
  load: vi.fn(), save: vi.fn(), held: vi.fn(), navigate: vi.fn(),
}));
vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: (method: string) => ({ call: method.endsWith("request_draft") ? load
    : method.endsWith("create_request") ? save : held }),
}));
vi.mock("../../../lib/stores/connectivityStore", () => ({ useConnectivityStore: () => true }));
vi.mock("../navigation", () => ({ navigateToStock: navigate }));
afterEach(() => { localStorage.clear(); vi.unstubAllGlobals(); vi.clearAllMocks(); });

it.each([null, "Approval"])("saves edits without holding or submitting (workflow: %s)", async workflow => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const data = { name: "MR-1", modified: "v1", requiredBy: "2027-01-01", notes: "Keep cold",
    workflow, submitAllowed: true, lines: [{ item: { item_code: "MILK", item_name: "Milk", stock_uom: "L" }, qty: 4, uom: "L" }] };
  load.mockResolvedValue({ message: { ok: true, data } });
  held.mockResolvedValue({ message: { ok: true, data: [] } });
  save.mockResolvedValue({ message: { ok: true, data: { name: "MR-1", docstatus: 0 } } });
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    await act(() => root.render(<RequestPage profile="P" warehouse="W" user="U" requestName="MR-1" atTop fromStock />));
    const buttons = [...host.querySelectorAll("button")];
    expect(buttons.some(b => ["Hold", "Clear items", "Submit request"].includes(b.textContent || ""))).toBe(false);
    await act(() => buttons.find(b => b.textContent === "Save")!.click());
    expect(save).toHaveBeenCalledTimes(1);
    expect(save).toHaveBeenCalledWith(expect.objectContaining({ save_only: true, draft_name: "MR-1",
      draft_modified: "v1", items: [{ item_code: "MILK", qty: 4, uom: "L" }] }));
    expect(save.mock.calls[0][0]).not.toHaveProperty("hold");
    expect(navigate).toHaveBeenCalledWith("requests", "MR-1");
  } finally { await act(() => root.unmount()); host.remove(); }
});
