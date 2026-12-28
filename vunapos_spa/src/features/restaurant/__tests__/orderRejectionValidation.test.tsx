// @vitest-environment jsdom
import { act, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { QrOrderBanner } from "../components/QrOrderBanner";
import { KioskOrderBanner } from "../components/KioskOrderBanner";
import type { RestaurantSessionDTO } from "../types";
const calls = vi.hoisted(() => ({ reject: vi.fn(), cancel: vi.fn() }));
vi.mock("frappe-react-sdk", () => ({ useFrappePostCall: () => ({ call: vi.fn() }) }));
vi.mock("../../../services/vunaApi", async original => ({
  ...await original<typeof import("../../../services/vunaApi")>(), rejectQrOrder: calls.reject, cancelKioskOrder: calls.cancel,
}));
vi.mock("../../pos/hooks/useBootstrapData", () => ({ useBootstrapData: () => ({ data: {
  can_take_payment: true, restaurant: { require_manager_pin_order_cancel: true },
} }) }));
vi.mock("../components/SessionBill", () => ({ SessionBill: () => null }));
vi.mock("../../pos/components/ManagerPinDialog", () => ({
  ManagerPinDialog: ({ isOpen }: { isOpen: boolean }) => isOpen ? <div>Manager approval</div> : null,
}));
vi.mock("../../../components/ui/ConfirmDialog", () => ({
  ConfirmDialog: ({ isOpen, children, onConfirm, confirmDisabled }: { isOpen: boolean; children: ReactNode; onConfirm: () => void; confirmDisabled: boolean }) =>
    isOpen ? <div>{children}<button disabled={confirmDisabled} onClick={onConfirm}>Confirm</button></div> : null,
}));
it.each(["qr", "kiosk"])("requires a reason before %s rejection or approval", async kind => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  calls.reject.mockClear(); calls.cancel.mockClear();
  const session = { name: "VISIT", status: "Open", qr_status: "Pending", kiosk_status: "Awaiting Payment", tables: [], rounds: [] } as unknown as RestaurantSessionDTO;
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  const click = async (label: string) => act(() => [...host.querySelectorAll("button")].find(button => button.textContent === label)!.click());
  try {
    await act(() => root.render(kind === "qr"
      ? <QrOrderBanner session={session} posProfile="Till" onChanged={vi.fn()} />
      : <KioskOrderBanner session={session} posProfile="Till" onChanged={vi.fn()} />));
    await click(kind === "qr" ? "Reject" : "Cancel order");
    await click("Confirm");
    const input = host.querySelector("textarea")!;
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(input);
    expect(calls.reject).not.toHaveBeenCalled(); expect(calls.cancel).not.toHaveBeenCalled();
    expect(host.textContent).not.toContain("Manager approval");
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, "Guest changed plans");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.getAttribute("aria-invalid")).toBe("false");
    await click("Confirm");
    if (kind === "qr") expect(calls.reject).toHaveBeenCalledWith(expect.anything(), { session: "VISIT", pos_profile: "Till", reason: "Guest changed plans" });
    else { expect(host.textContent).toContain("Manager approval"); expect(calls.cancel).not.toHaveBeenCalled(); }
  } finally { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
