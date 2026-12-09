// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { navigateToPosPage, navigateToRestaurantSession } from "../../../lib/stores/navigationStore";
import { useUnsavedChangesGuard } from "../hooks/useUnsavedChangesGuard";
import { navigateToNewRequest } from "../../stock/navigation";

it("lets a stored dining round visit stock without accepting a discard prompt", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  const node = document.createElement("div");
  const root = createRoot(node);
  function Guard() {
    return <>{useUnsavedChangesGuard(true, true).pendingPage}</>;
  }
  try {
    navigateToRestaurantSession("RS-1");
    await act(async () => root.render(<Guard />));
    await act(async () => navigateToPosPage("Floor"));
    expect(node.textContent).toBe("Floor");
    expect(location.pathname).toBe("/vunapos/order/session/RS-1");
    await act(async () => navigateToPosPage("End Transit"));
    expect(location.pathname).toBe("/vunapos/stock-transfers");
    await act(async () => root.render(null));
    navigateToNewRequest();
    expect(location.pathname).toBe("/vunapos/stock-transfers/new-request");
    navigateToRestaurantSession("RS-1", { resumeRound: true });
    expect(location.pathname).toBe("/vunapos/order/session/RS-1");
    expect(history.state.resumeRound).toBe(true);
  } finally {
    await act(async () => root.unmount());
  }
});
