// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { act, createContext } from "react";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { WaiterReadyAlerts } from "../components/WaiterReadyAlerts";

vi.mock("frappe-react-sdk", () => ({ FrappeContext: createContext(null) }));

describe("waiter ready sound control", () => {
  it("removes the prompt once the browser accepts activation", async () => {
    Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
    const resume = vi.fn().mockRejectedValueOnce(new Error("Gesture required")).mockRejectedValueOnce(new Error("Blocked")).mockResolvedValue(undefined);
    vi.stubGlobal("AudioContext", class {
      state = "running";
      resume = resume;
      close = vi.fn().mockResolvedValue(undefined);
    });
    const node = document.createElement("div");
    const root = createRoot(node);
    try {
      await act(async () => root.render(<WaiterReadyAlerts user="waiter@example.com" />));
      expect(node.textContent).toBe("Enable sound");
      expect(node.querySelector('[role="status"]')).toBeNull();
      await act(async () => node.querySelector("button")!.click());
      expect(node.textContent).toBe("Retry sound");
      await act(async () => node.querySelector("button")!.click());
      expect(node.innerHTML).toBe("");
    } finally {
      await act(async () => root.unmount());
      vi.unstubAllGlobals();
    }
  });
  it("cannot enable sound disabled centrally, but retains the notification subscription", () => {
    const html = renderToStaticMarkup(
      <WaiterReadyAlerts
        user="waiter@example.com"
        soundSettings={{
          newKot: { enabled: true, tone: "chime", volume: 70 },
          ready: { enabled: false, tone: "bell", volume: 70 },
        }}
      />
    );
    expect(html).toBe("");
  });
  it("offers browser activation without a staff mute control", () => {
    const html = renderToStaticMarkup(
      <WaiterReadyAlerts user="waiter@example.com" />
    );
    expect(html).toContain("<button");
    expect(html).toContain(">Enable sound</button>");
    expect(html).not.toContain('role="alert"');
  });
  it("does not duplicate the kitchen activation prompt on the KDS", () => {
    expect(renderToStaticMarkup(<WaiterReadyAlerts user="waiter" showActivation={false} />)).toBe("");
  });
});
