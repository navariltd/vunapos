// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useBootstrapSync } from "../hooks/useBootstrapSync";
import { useBootstrapSyncStore } from "../../../lib/stores/bootstrapSyncStore";

const mocks = vi.hoisted(() => ({
  config: vi.fn(),
  delta: vi.fn(),
  ping: vi.fn(),
  subscribe: vi.fn(),
}));
vi.mock("../../../lib/cacheEngine", () => ({
  hydrateConfig: mocks.config,
  applyDelta: mocks.delta,
}));
vi.mock("../../../lib/stores/connectivityStore", () => ({
  checkReachability: mocks.ping,
  onConnectivityChange: mocks.subscribe,
}));
let node: HTMLDivElement;
let root: Root;
let connection: (state: string) => void;
function Startup() {
  const { phase } = useBootstrapSync();
  return <span>{phase}</span>;
}
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.clearAllMocks();
  mocks.config.mockResolvedValue(undefined);
  mocks.delta.mockResolvedValue(undefined);
  mocks.ping.mockResolvedValue(undefined);
  mocks.subscribe.mockImplementation((listener: typeof connection) => {
    connection = listener;
    return vi.fn();
  });
  useBootstrapSyncStore.setState({
    phase: "hydrating",
    error: null,
    errorCode: null,
  });
  node = document.createElement("div");
  document.body.append(node);
  root = createRoot(node);
});
afterEach(async () => {
  await act(async () => root.unmount());
  node.remove();
});
it("does not start a second catalogue refresh when the initial ping succeeds", async () => {
  await act(async () => root.render(<Startup />));
  await act(async () => connection("checking"));
  await act(async () => connection("reachable"));
  expect(mocks.delta).toHaveBeenCalledOnce();
  expect(mocks.config).toHaveBeenCalledOnce();
  expect(node.textContent).toBe("ready");
});
it("still refreshes when connectivity actually recovers", async () => {
  await act(async () => root.render(<Startup />));
  await act(async () => connection("unreachable"));
  await act(async () => connection("checking"));
  await act(async () => connection("reachable"));
  expect(mocks.delta).toHaveBeenCalledTimes(2);
});
it("makes configuration ready without waiting for the catalogue", async () => {
  mocks.delta.mockReturnValue(new Promise(() => {}));
  await act(async () => root.render(<Startup />));
  expect(node.textContent).toBe("ready");
});
