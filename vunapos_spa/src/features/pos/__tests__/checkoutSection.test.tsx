// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { CheckoutSection } from "../components/CheckoutSection";

it("retains field state when collapsed and exposes required details", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.body.appendChild(document.createElement("div"));
  const root = createRoot(node);
  const render = (forceOpen = false) => root.render(<CheckoutSection title="Details" forceOpen={forceOpen}>
    <input aria-label="Reference" defaultValue="preserved" />
  </CheckoutSection>);
  try {
    await act(async () => render());
    const button = node.querySelector("button")!;
    const input = node.querySelector("input")!;
    expect(button.getAttribute("aria-expanded")).toBe("false");
    await act(async () => button.click());
    expect(button.getAttribute("aria-expanded")).toBe("true");
    input.value = "edited reference";
    await act(async () => button.click());
    expect(node.querySelector("input")).toBe(input);
    expect(input.value).toBe("edited reference");
    await act(async () => render(true));
    expect(button.getAttribute("aria-expanded")).toBe("true");
    expect(input.value).toBe("edited reference");
  } finally {
    await act(async () => root.unmount());
    node.remove();
  }
});
