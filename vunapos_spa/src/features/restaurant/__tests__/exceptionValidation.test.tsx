// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { RemakeItems } from "../components/RemakeItems";
import { RecordWaste } from "../components/RecordWaste";
import { RejectPreparedItems } from "../components/RejectPreparedItems";
import { StopPreparation } from "../components/StopPreparation";
const calls = vi.hoisted(() => ({ preview: vi.fn(), write: vi.fn() }));
vi.mock("frappe-react-sdk", () => ({
  useFrappePostCall: (method: string) => ({ call: method.includes("preview") ? calls.preview : calls.write }),
}));
vi.mock("../../../components/ui/ConfirmDialog", () => ({
  ConfirmDialog: ({ isOpen, children, onConfirm, confirmDisabled }: { isOpen: boolean; children: ReactNode; onConfirm: () => void; confirmDisabled: boolean }) =>
    isOpen ? <div>{children}<button disabled={confirmDisabled} onClick={onConfirm}>Confirm</button></div> : null,
}));
it.each([RemakeItems, RecordWaste, RejectPreparedItems, StopPreparation])("marks missing selection and reason before issuing a stock/food command (%#)", async Component => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const frames: FrameRequestCallback[] = [];
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => { frames.push(callback); return frames.length; });
  calls.write.mockClear();
  calls.preview.mockResolvedValue({ ok: true, data: { ticket: "T", fingerprint: "v1", lines: [
    { line_id: "meal", item_name: "Meal", max_qty: 2, qty: 2, ready_qty: 0, uom: "Nos", materials: [] },
  ] } });
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    await act(() => root.render(<Component ticket="T" allowed onChanged={vi.fn()} />));
    await act(() => host.querySelector("button")!.click());
    await act(() => [...host.querySelectorAll("button")].find(button => button.textContent === "Confirm")!.click());
    await act(() => frames.splice(0).forEach(callback => callback(0)));
    expect(calls.write).not.toHaveBeenCalled();
    expect(host.querySelector('textarea[aria-invalid="true"]')).not.toBeNull();
    expect(host.textContent).toContain("Enter a reason.");
    const input = host.querySelector("textarea")!;
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Kitchen issue");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(host.textContent).not.toContain("Enter a reason.");
  } finally { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
