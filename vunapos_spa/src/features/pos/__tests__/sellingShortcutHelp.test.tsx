// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { SellingShortcutHelp } from "../components/SellingShortcutHelp";

it("dismisses shortcuts on backdrop clicks but not content or dialog padding", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  try {
    await act(async () => root.render(<SellingShortcutHelp checkout />));
    const dialog = node.querySelector("dialog")!;
    const close = vi.fn();
    dialog.close = close;
    vi.spyOn(dialog, "getBoundingClientRect").mockReturnValue({
      left: 100, right: 500, top: 100, bottom: 600,
      width: 400, height: 500, x: 100, y: 100, toJSON: () => ({}),
    });
    const click = async (target: Element, x: number, y: number) => act(async () => {
      target.dispatchEvent(new MouseEvent("click", { bubbles: true, clientX: x, clientY: y }));
    });
    await click(dialog.querySelector("h2")!, 200, 120);
    await click(dialog, 110, 110);
    expect(close).not.toHaveBeenCalled();
    await click(dialog, 50, 150);
    expect(close).toHaveBeenCalledTimes(1);
    await click(dialog.querySelector("button")!, 450, 120);
    expect(close).toHaveBeenCalledTimes(2);
  } finally {
    await act(async () => root.unmount());
    node.remove();
    vi.restoreAllMocks();
  }
});
