// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { useMenuAutoAdd } from "../hooks/useMenuAutoAdd";

it("adds only the current match once and cancels when the search is cleared or ambiguous", () => {
  vi.useFakeTimers();
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const root = createRoot(document.createElement("div"));
  const add = vi.fn();
  function Search({ query, match }: { query: string; match: string | null }) {
    useMenuAutoAdd(query, match, () => add(match));
    return null;
  }
  const search = (query: string, match: string | null) =>
    act(() => root.render(<Search query={query} match={match} />));
  const wait = (ms: number) => act(() => { vi.advanceTimersByTime(ms); });
  try {
    search("tea", "Tea");
    search("tea", null);
    wait(400);
    search("coffee", "Coffee");
    search("", null);
    wait(400);
    expect(add).not.toHaveBeenCalled();
    search("tea", "Tea");
    search("iced", "Iced Tea");
    wait(300);
    search("iced", "Iced Tea");
    wait(500);
    expect(add.mock.calls).toEqual([["Iced Tea"]]);
  } finally {
    act(() => root.unmount());
    vi.useRealTimers();
    vi.unstubAllGlobals();
  }
});
