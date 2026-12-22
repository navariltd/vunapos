// @vitest-environment jsdom
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ValidatedField } from "./ValidatedField";

it("shows required errors only after validation and clears them when corrected", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  function Form() {
    const [value, setValue] = useState("");
    return <details><summary>Details</summary><ValidatedField><input required value={value}
      onChange={e => setValue(e.target.value)} /></ValidatedField></details>;
  }
  try {
    await act(() => root.render(<Form />));
    const input = host.querySelector("input")!;
    expect(host.querySelector('[role="alert"]')).toBeNull();
    await act(() => { input.checkValidity(); });
    expect(input.getAttribute("aria-invalid")).toBe("true");
    expect(host.querySelector("details")?.open).toBe(true);
    expect(host.textContent).toContain("This field is required.");
    expect(input.className).toContain("border-error");
    expect(input.getAttribute("aria-describedby")).toBe(host.querySelector('[role="alert"]')?.id);
    await act(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(input, "Warehouse");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(input.value).toBe("Warehouse");
    expect(host.querySelector('[role="alert"]')).toBeNull();
    expect(input.hasAttribute("aria-invalid")).toBe(false);
  } finally { await act(() => root.unmount()); host.remove(); }
});
