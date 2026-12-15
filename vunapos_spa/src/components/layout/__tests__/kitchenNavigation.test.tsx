// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { MobilePrimaryNav } from "../MobileNavigation";
import { useNavigationStore } from "../../../lib/stores/navigationStore";

it("gives the board the full viewport and keeps a return link from Profile", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  const initial = useNavigationStore.getState();
  try {
    useNavigationStore.setState({ activePage: "Kitchen" });
    await act(async () => root.render(<MobilePrimaryNav mode="Restaurant" features={{ kitchenOnly: true }} />));
    expect(node.querySelector("nav")).toBeNull();
    await act(async () => useNavigationStore.setState({ activePage: "Profile" }));
    expect(node.querySelector("a")?.getAttribute("href")).toBe("/vunapos/kitchen");
  } finally {
    await act(async () => root.unmount());
    useNavigationStore.setState(initial);
  }
});
