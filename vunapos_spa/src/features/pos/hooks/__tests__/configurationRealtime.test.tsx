// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useConfigurationRealtime, type ConfigurationChangeEvent } from "../useConfigurationRealtime";

const { listener } = vi.hoisted(() => ({ listener: vi.fn() }));
vi.mock("frappe-react-sdk", () => ({ useFrappeEventListener: listener }));

it("keeps distinct changes in each burst, including changes received during a refresh", async () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  let finish!: () => void;
  const refresh = vi.fn((_events: ConfigurationChangeEvent[]) => Promise.resolve())
    .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve; }));
  function Probe() { useConfigurationRealtime(refresh); return null; }
  try {
    await act(async () => root.render(<Probe />));
    const emit = (doctype: string) => listener.mock.lastCall![1]({ doctype });
    emit("Item Price"); emit("Item Price"); emit("Mode of Payment");
    await vi.advanceTimersByTimeAsync(350);
    expect(refresh.mock.calls[0][0]).toEqual([{ doctype: "Item Price" }, { doctype: "Mode of Payment" }]);
    emit("POS Profile"); emit("Kitchen Station");
    await vi.advanceTimersByTimeAsync(350);
    expect(refresh).toHaveBeenCalledTimes(1);
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(refresh.mock.calls[1][0]).toEqual([{ doctype: "POS Profile" }, { doctype: "Kitchen Station" }]);
  } finally {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  }
});
