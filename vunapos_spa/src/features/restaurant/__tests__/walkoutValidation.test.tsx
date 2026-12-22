// @vitest-environment jsdom
import { act, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { WalkoutConfirmation } from "../components/RecordWalkout";

vi.mock("frappe-react-sdk", () => ({ useFrappePostCall: () => ({ call: vi.fn() }) }));
vi.mock("../../../components/ui/ConfirmDialog", () => ({
  ConfirmDialog: ({ children, onConfirm, confirmDisabled }: { children: ReactNode; onConfirm: () => void; confirmDisabled: boolean }) =>
    <div>{children}<button disabled={confirmDisabled} onClick={onConfirm}>Confirm</button></div>,
}));
it("focuses a missing reason, clears corrected feedback and only confirms valid input", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const confirmed = vi.fn();
  function Form() {
    const [reason, setReason] = useState("");
    return <WalkoutConfirmation open busy={false} reason={reason} balance={75} customer="Guest" error=""
      onReason={setReason} onConfirm={confirmed} onCancel={vi.fn()} />;
  }
  const host = document.body.appendChild(document.createElement("div")), root = createRoot(host);
  try {
    await act(() => root.render(<Form />));
    const input = host.querySelector("textarea")!;
    const type = async (value: string) => act(() => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value")!.set!.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await type("   ");
    await act(() => host.querySelector("button")!.click());
    expect(confirmed).not.toHaveBeenCalled();
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(document.activeElement).toBe(input);
    expect(host.textContent).toContain("Enter a reason for the walkout.");
    await type("x".repeat(501));
    await act(() => host.querySelector("button")!.click());
    expect(confirmed).not.toHaveBeenCalled();
    expect(host.textContent).toContain("Use 500 characters or fewer.");
    await type("Guest left");
    expect(input.getAttribute("aria-invalid")).toBe("false");
    expect(host.textContent).not.toContain("Use 500 characters or fewer.");
    await act(() => host.querySelector("button")!.click());
    expect(confirmed).toHaveBeenCalledTimes(1);
  } finally { await act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
