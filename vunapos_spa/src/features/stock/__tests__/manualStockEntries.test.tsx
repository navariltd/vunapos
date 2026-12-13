// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { ManualStockEntries } from "../ManualStockEntries";

const { submit, refresh } = vi.hoisted(() => ({
  submit: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: () => ({ call: submit }),
  useFrappeGetCall: () => ({
    data: {
      message: {
        ok: true,
        data: {
          name: "STE-1",
          stock_entry_type: "Repack",
          can_submit: true,
          docstatus: 0,
          modified: "v1",
          remarks: "Rebagged",
          items: [
            { item_code: "F61", qty: 2, uom: "Pcs", s_warehouse: "Depot" },
          ],
        },
      },
    },
    mutate: refresh,
  }),
}));

it("reviews the saved rows and confirms before posting the reviewed version", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  try {
    submit.mockResolvedValue({ message: { ok: true, data: {} } });
    await act(() =>
      root.render(
        <ManualStockEntries profile="Till" name="STE-1" />
      )
    );
    expect(host.textContent).toContain("Rebagged");
    expect(host.querySelector('button[aria-label="Back to stock entries"] svg')).not.toBeNull();
    expect(host.textContent).not.toContain("Open in Desk");
    expect(host.textContent).toContain("F61");
    const click = (text: string) =>
      Array.from(document.querySelectorAll("button"))
        .find((b) => b.textContent === text)!
        .click();
    await act(() => click("Submit stock entry"));
    expect(submit).not.toHaveBeenCalled();
    await act(() => click("Submit"));
    expect(submit).toHaveBeenCalledWith({
      pos_profile: "Till",
      name: "STE-1",
      modified: "v1",
    });
    expect(refresh).toHaveBeenCalled();
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
