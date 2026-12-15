// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { retailConfigurationRefresh, useConfigurationRealtime, type ConfigurationChangeEvent } from "../useConfigurationRealtime";

const { listener } = vi.hoisted(() => ({ listener: vi.fn() }));
vi.mock("frappe-react-sdk", () => ({ useFrappeEventListener: listener }));

it("keeps restaurant-only changes off retail tills without swallowing pricing or access changes", () => {
  const kitchen = [{ doctype: "Kitchen Station" }, { doctype: "Restaurant Menu" }];
  expect(retailConfigurationRefresh(kitchen)).toBe("none");
  expect(retailConfigurationRefresh([...kitchen, { doctype: "Mode of Payment" }])).toBe("payments");
  for (const doctype of ["Pricing Rule", "Item Price", "POS Profile", undefined]) {
    expect(retailConfigurationRefresh([...kitchen, { doctype }])).toBe("full");
  }
});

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
