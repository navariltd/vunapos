// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useBootstrapData } from "../hooks/useBootstrapData";
import { db } from "../../../lib/db";
import { useRuntimeCacheStore } from "../../../lib/stores/runtimeCacheStore";

vi.mock("frappe-react-sdk", () => ({
  useFrappeAuth: () => ({ currentUser: "cashier" }),
}));
it("reads a loaded profile on first render and reacts to profile switches", async () => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  await db.profile.clear();
  await db.profile.put({ name: "Till A", company: "Company" });
  const frames: string[] = [];
  function Screen() {
    const result = useBootstrapData();
    frames.push(result.data?.pos_profile || "Loading");
    return createElement("span", null, result.data?.pos_profile);
  }
  const node = document.createElement("div");
  const root = createRoot(node);
  try {
    await act(async () => root.render(createElement(Screen)));
    expect(frames[0]).toBe("Till A");
    await act(async () => {
      await db.profile.clear();
      await db.profile.put({ name: "Till B", company: "Company" });
      useRuntimeCacheStore.getState().touch();
    });
    expect(node.textContent).toBe("Till B");
    expect(frames).not.toContain("Loading");
  } finally {
    await act(async () => root.unmount());
    await db.profile.clear();
  }
});
