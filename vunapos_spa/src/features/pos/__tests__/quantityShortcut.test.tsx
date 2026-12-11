// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { it, expect, vi } from "vitest";
import { CartLineSummary } from "../components/CartLineSummary";

it("discards a typed quantity on Escape and applies it only once on Enter", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const update = vi.fn(async () => {});
  try {
    await act(async () =>
      root.render(
        <CartLineSummary
          item={{
            row_name: "r",
            item_code: "milk",
            item_name: "Milk",
            qty: 1,
            amount: 30,
            rate: 30,
          }}
          lineId="r"
          onRemove={vi.fn()}
          onUpdateQty={update}
        />
      )
    );
    const input = node.querySelector("input")!;
    for (const key of ["Escape", "Enter"]) {
      input.focus();
      await act(async () => {
        Object.getOwnPropertyDescriptor(
          HTMLInputElement.prototype,
          "value"
        )!.set!.call(input, "3");
        input.dispatchEvent(new Event("input", { bubbles: true }));
      });
      await act(async () =>
        input.dispatchEvent(
          new KeyboardEvent("keydown", { key, bubbles: true })
        )
      );
      if (key === "Escape") {
        expect(update).not.toHaveBeenCalled();
        expect(input.value).toBe("1");
      }
    }
    expect(update).toHaveBeenCalledExactlyOnceWith("r", 3);
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});
