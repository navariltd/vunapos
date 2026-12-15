// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { StockItemCode } from "../StockItemCode";

it("reveals the intact clipped code on focus or tap without expanding the row", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const code = "DAIRY-FRESH-MILK-200ML-CARTON-OF-24";
  try {
    await act(() => root.render(<StockItemCode code="F61" />));
    const button = host.querySelector("button")!;
    expect(button.disabled).toBe(true);
    Object.defineProperties(button, {clientWidth:{value:90}, scrollWidth:{value:240}});
    await act(() => root.render(<StockItemCode code={code} />));
    await act(() => button.focus());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(code);
    await act(() => document.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape"})));
    expect(document.querySelector('[role="tooltip"]')).toBeNull();
    await act(() => button.click());
    expect(document.querySelector('[role="tooltip"]')?.textContent).toBe(code);
    expect(host.querySelector('[role="tooltip"]')).toBeNull();
  } finally {
    await act(() => root.unmount());
    host.remove();
    vi.unstubAllGlobals();
  }
});
