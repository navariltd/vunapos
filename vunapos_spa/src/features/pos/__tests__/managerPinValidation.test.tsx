// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ManagerPinDialog } from "../components/ManagerPinDialog";
const calls = vi.hoisted(() => ({ verify: vi.fn() }));
vi.mock("frappe-react-sdk", () => ({ useFrappePostCall: () => ({ call: vi.fn() }) }));
vi.mock("../../../services/vunaApi", async (original) => ({
  ...await original<typeof import("../../../services/vunaApi")>(), verifyManagerPin: calls.verify,
}));
vi.mock("../../../components/ui/useOverlayViewport", () => ({ useOverlayViewport: () => null }));
it("marks and focuses an invalid PIN without requesting approval", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    await act(() => root.render(<ManagerPinDialog isOpen posProfile="Till" onApproved={vi.fn()} onCancel={vi.fn()} />));
    await act(() => host.querySelectorAll("button")[1].click());
    const input = host.querySelector("input")!;
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(input);
    expect(calls.verify).not.toHaveBeenCalled();
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "1234");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.getAttribute("aria-invalid")).toBe("false");
  } finally { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
